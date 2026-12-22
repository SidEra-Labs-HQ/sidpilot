const { conversation } = require("./conversation");
const { Speech, noTranscript } = require("./speech");
const { readMessage, IncompleteResponseError } = require("./chat-stream");
const { instructions } = require("./realtime");
const { tool, validate, LocalCommands } = require("./commands");

function screenDebug(...a) {
  if (process.env.SIDPILOT_DEBUG === "1") console.error("[screen]", ...a);
}

// This check only adds a hint to the displayed answer. Some gateways leave
// a closing tool tag and an extra brace after the JSON. Never dispatch it.
function desktopAsText(content) {
  const text = content.trim();
  if (!text.startsWith("{") && !text.startsWith("<tool_call>")) return false;
  try {
    const plan = JSON.parse(
      text.replace(/^<tool_call>/, "").replace(/}}?\s*<\/tool_call>$/, "}"),
    );
    if (Object.keys(plan).length !== 1) return false;
    validate(plan.steps);
    return true;
  } catch {
    return false;
  }
}

// A rejected request can quote the Authorization header, for example when the
// key contains a line break. Match only known causes. Never show the raw error.
function requestFailure(error) {
  if (error?.name === "TimeoutError") return "{provider} timed out. Try again.";
  if (error instanceof IncompleteResponseError)
    return "The response from {provider} ended early. Check your connection.";
  switch (error?.cause?.code) {
    case "ENOTFOUND":
    case "EAI_AGAIN":
      return "Could not resolve {provider}. Check your network and DNS.";
    case "ECONNREFUSED":
      return "The {provider} connection was refused. Check your network or proxy settings.";
    case "ENETUNREACH":
    case "EHOSTUNREACH":
    case "ENETDOWN":
    case "ETIMEDOUT":
    case "UND_ERR_CONNECT_TIMEOUT":
      return "Could not reach {provider}. Check your network or proxy settings.";
    case "CERT_NOT_YET_VALID":
    case "CERT_HAS_EXPIRED":
    case "CERT_REVOKED":
    case "CERT_UNTRUSTED":
    case "CERT_REJECTED":
    case "CERT_SIGNATURE_FAILURE":
    case "DEPTH_ZERO_SELF_SIGNED_CERT":
    case "SELF_SIGNED_CERT_IN_CHAIN":
    case "UNABLE_TO_GET_ISSUER_CERT":
    case "UNABLE_TO_GET_ISSUER_CERT_LOCALLY":
    case "UNABLE_TO_VERIFY_LEAF_SIGNATURE":
    case "ERR_TLS_CERT_ALTNAME_INVALID":
      return "Could not verify the {provider} server certificate. Check your device clock or contact your network administrator.";
    default:
      return "{provider} request failed. Check your network and API key.";
  }
}

// Screens the agent may look at for one request. Long tasks ("find repos
// for X, then open the best one and summarise its README") need more than a
// quick command. SIDPILOT_MAX_STEPS sets it, from 5 to 200.
function maxSteps(env = process.env) {
  const n = Number(env.SIDPILOT_MAX_STEPS);
  return Number.isInteger(n) && n >= 5 && n <= 200 ? n : 40;
}

// A task can run for a long time on a slow local model, but not forever.
// SIDPILOT_TASK_MINUTES sets the limit, from 1 to 240.
function taskMinutes(env = process.env) {
  const n = Number(env.SIDPILOT_TASK_MINUTES);
  return Number.isInteger(n) && n >= 1 && n <= 240 ? n : 60;
}

// Bounded retry of the model request only. Nothing on screen has run for
// this step yet, so trying again repeats no click or typing.
const RETRIES = 2;
const MAX_RETRY_MS = 10000;
const RETRY_STATUS = new Set([429, 500, 502, 503, 504]);
const RETRY_NETWORK = new Set([
  "ECONNRESET",
  "EPIPE",
  "EAI_AGAIN",
  "ETIMEDOUT",
  "UND_ERR_SOCKET",
  "UND_ERR_CONNECT_TIMEOUT",
]);

// 500 ms, then 1 s, doubling to at most 10 s, with 10% jitter.
function retryDelay(attempt, random = Math.random) {
  const base = Math.min(MAX_RETRY_MS, 500 * 2 ** attempt);
  return Math.min(MAX_RETRY_MS, Math.round(base * (0.9 + 0.2 * random())));
}

// How long to wait before trying again, or null to give up now.
function retryWait(error, res, attempt, random) {
  if (attempt >= RETRIES) return null;
  if (error) {
    // Our own timeout or a stop is never retried.
    if (error.name === "TimeoutError" || error.name === "AbortError")
      return null;
    return RETRY_NETWORK.has(error.cause?.code)
      ? retryDelay(attempt, random)
      : null;
  }
  if (!RETRY_STATUS.has(res.status)) return null;
  const header = res.headers?.get?.("retry-after");
  if (header != null && header !== "") {
    const seconds = Number(header);
    const ms = Number.isFinite(seconds)
      ? seconds * 1000
      : Date.parse(header) - Date.now();
    // Never retry earlier than the server asked; give up if that is too long.
    if (Number.isFinite(ms) && ms > 0)
      return ms <= MAX_RETRY_MS ? Math.ceil(ms) : null;
  }
  return retryDelay(attempt, random);
}

function sleep(ms, signal) {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal?.addEventListener("abort", done, { once: true });
  });
}

// Busy servers and retired models need different fixes, so say which one it is.
function httpFailure(label, status) {
  const known = {
    401: "Check your " + label + " API key.",
    402: label + " needs more credits.",
    429: label + " rate limit reached. Try again shortly.",
  }[status];
  if (known) return known;
  if ([500, 502, 503, 504].includes(status))
    return (
      label +
      " is busy or down right now (" +
      status +
      "). Try again in a minute."
    );
  if (status === 404 || status === 410)
    return (
      label +
      " no longer offers this model (" +
      status +
      "). Choose another model in Settings."
    );
  return label + " returned " + status + ". Check model availability.";
}

class ChatCompletions {
  constructor(key, callbacks, request = fetch) {
    Object.assign(this, callbacks);
    this.shortcuts ??= new LocalCommands();
    this.key = key;
    this.request = request;
    this.history = [];
    this.rate = this.constructor.rate;
    this.memories = Array.isArray(callbacks.memories) ? callbacks.memories : [];
    this.speech = new Speech(
      () => {
        this.interrupt();
        this.status("Listening…");
      },
      (audio, pending) => this.ask(null, audio, pending),
      this.prepare,
      this.rate,
    );
  }
  audio(data) {
    this.speech.push(data);
  }
  async ask(text, audio, pending) {
    if (this.closed) return;
    this.turn?.abort();
    const { label } = this.constructor;
    const endpoint = this.constructor.endpoint ?? this.endpoint;
    const turn = pending?.controller ?? new AbortController();
    this.turn = turn;
    this.notes = [];
    this.working = null;
    try {
      if (audio && this.speech.recognize) {
        this.arm();
        this.status("Transcribing locally…");
        text = await this.speech.transcript(audio, turn.signal, pending);
        if (turn.signal.aborted) return;
        if (!text) return noTranscript(this);
        this.partial?.(text);
        // The fast assistant (timers, lists, music, apps) answers first.
        const assisted = await this.assist?.(text, turn.signal);
        if (turn.signal.aborted) return;
        const rest = typeof assisted === "object" ? assisted?.rest : null;
        if (assisted && !rest) {
          this.done(assisted);
          return;
        }
        if (rest) {
          // The assistant did the start; the screen agent does the rest.
          this.status(assisted.message);
          text = `${rest}\n(SidPilot already did this: ${assisted.message}. Continue from the current screen.)`;
        }
        const workflow = !rest && this.workflow?.(text);
        if (workflow) {
          const result = await workflow;
          if (!turn.signal.aborted) this.done(result);
          return;
        }
        const step = !rest && this.shortcuts.match(text, this.language);
        const numbered = !rest && this.numbers?.(text);
        if (numbered) {
          const result = await numbered;
          if (!turn.signal.aborted) this.done(result);
          return;
        }
        if (step) {
          const result = await this.act(validate([step]), true);
          if (turn.signal.aborted) return;
          this.shortcuts.completed(step);
          this.done(result || "Done · " + text);
          return;
        }
        if (!rest && this.point && (await this.point(text))) {
          if (!turn.signal.aborted) this.done("Marked");
          return;
        }
        if (turn.signal.aborted) return;
        audio = null;
      }
      const dialogue =
        !audio && conversation(text, this.history, this.preferences);
      const messages = dialogue || [
        {
          role: "system",
          content:
            (this.constructor.system ? this.constructor.system + "\n" : "") +
            instructions +
            (this.system ? "\n" + this.system : "") +
            "\n" +
            this.preferences +
            (this.memories?.length
              ? "\n\nUser memories to keep in mind:\n" +
                this.memories.map((m) => "- " + m).join("\n")
              : ""),
        },
        ...this.history,
      ];
      const prompt = audio
        ? {
            type: "input_audio",
            input_audio: { format: "wav", data: audio.split(",")[1] },
          }
        : { type: "text", text };
      const seen = new Set();
      let last = "";
      let repeats = 0;
      const limit = this.maxSteps ?? maxSteps();
      const now = this.now ?? Date.now;
      const started = now();
      const minutes = this.taskMinutes ?? taskMinutes();
      if (!dialogue) this.working = turn;
      for (let i = 0; i < limit; i++) {
        if (i && now() - started > minutes * 60000)
          throw Error(`Paused after ${minutes} minutes.`);
        this.arm();
        let capMs = 0;
        if (!dialogue) {
          this.status("Looking…");
          const tCap = performance.now();
          const url = await this.frame();
          capMs = performance.now() - tCap;
          if (turn.signal.aborted) return;
          const hint = this.observe && (await this.observe(url));
          if (turn.signal.aborted) return;
          // Corrections the user gave while this task ran ("no, the other
          // one") adjust the task on the next screen instead of restarting it.
          // They share the first text part, which stays in the history after
          // the screenshot is dropped, so later steps still see them.
          const notes = i && turn === this.turn ? this.notes.splice(0) : [];
          const content = [
            i
              ? {
                  type: "text",
                  text:
                    "Updated screen after your actions." +
                    (notes.length
                      ? " While you were working, the user said: " +
                        notes.map((n) => JSON.stringify(n)).join(" ") +
                        ". Treat it as a correction to this task, not a new task, and adjust from this screen."
                      : ""),
                }
              : prompt,
            ...(hint ? [{ type: "text", text: hint }] : []),
            // A local model may get a smaller copy. Positions are 0 to 1000
            // on each axis, so they still match the screen.
            {
              type: "image_url",
              image_url: { url: this.modelImage?.(url) ?? url },
            },
          ];
          messages.push({ role: "user", content });
        }
        this.status("Thinking…");
        let requestSignal;
        let res;
        for (let attempt = 0; ; attempt++) {
          requestSignal = AbortSignal.any([
            turn.signal,
            AbortSignal.timeout(this.timeout ?? 90000),
          ]);
          const modelStart = performance.now();
          let failed = null;
          res = await this.request(endpoint, {
            method: "POST",
            redirect: "error",
            signal: requestSignal,
            headers: {
              ...(this.key ? { Authorization: "Bearer " + this.key } : {}),
              "Content-Type": "application/json",
              ...this.constructor.headers,
            },
            body: JSON.stringify({
              model: this.model,
              ...(this.constructor.stream ? { stream: true } : {}),
              messages,
              tools: dialogue
                ? undefined
                : [
                    {
                      type: "function",
                      function: {
                        name: tool.name,
                        description: tool.description,
                        parameters: tool.parameters,
                      },
                    },
                  ],
              ...this.options?.(),
            }),
          }).catch((e) => {
            const modelMs = Math.round(performance.now() - modelStart);
            screenDebug(
              "model:",
              this.constructor.label,
              "failed after",
              modelMs + "ms",
            );
            failed = e;
            return null;
          });
          if (turn.signal.aborted) return;
          screenDebug(
            "step",
            i,
            "capMs",
            Math.round(capMs),
            "modelMs",
            Math.round(performance.now() - modelStart),
          );
          if (!failed && res.ok) break;
          const wait = retryWait(failed, res, attempt, this.random);
          if (wait == null) {
            if (failed) throw Error(this.failure(failed));
            throw Error(httpFailure(label, res.status));
          }
          res?.body?.cancel?.().catch?.(() => {});
          const retrying = "{provider} is busy. Trying again ({n}/{max})…";
          const values = { provider: label, n: attempt + 1, max: RETRIES };
          this.status(
            this.tr?.(retrying, values) ??
              retrying.replace(/\{(\w+)\}/g, (_, k) => values[k]),
          );
          await (this.wait ?? sleep)(wait, turn.signal);
          if (turn.signal.aborted) return;
        }
        const message = await readMessage(
          res,
          requestSignal,
          (partial) => {
            if (!turn.signal.aborted) this.status(partial);
          },
          label,
        );
        if (turn.signal.aborted) return;
        if (!message) throw Error("No response from " + label + ".");
        if (!message.tool_calls?.length) {
          if (typeof message.content !== "string" || !message.content.trim())
            throw Error("No answer from this model.");
          this.history = [
            ...this.history,
            { role: "user", content: text || "Previous spoken request" },
            { role: "assistant", content: message.content },
          ].slice(-8);
          let answer = message.content;
          if (!dialogue && desktopAsText(answer)) {
            const hint =
              "These steps came back as text and didn’t run. Choose a model that supports native tool calls.";
            answer += "\n\n" + (this.tr?.(hint) ?? hint);
          }
          this.done(answer);
          return;
        }
        if (
          dialogue ||
          message.tool_calls.length !== 1 ||
          !message.tool_calls[0]?.id ||
          message.tool_calls[0].function?.name !== tool.name
        )
          throw Error("Unsupported tool request.");
        const call = message.tool_calls[0];
        if (typeof call.id !== "string" || seen.has(call.id))
          throw Error("Paused · Duplicate tool request.");
        seen.add(call.id);
        let parsed;
        try {
          parsed = JSON.parse(call.function.arguments);
        } catch {
          throw Error("Invalid tool arguments from " + label + ".");
        }
        const steps = validate(parsed?.steps);
        // A model that keeps sending the same actions is usually stuck on a
        // screen that isn't changing. Stop before running them a third time.
        const key = JSON.stringify(steps);
        repeats = key === last ? repeats + 1 : 0;
        last = key;
        if (repeats >= 2)
          throw Error(
            "Paused · The same actions came back 3 times. The screen may not be changing.",
          );
        const result = await this.act(steps);
        if (turn.signal.aborted) return;
        messages.at(-1).content.splice(1);
        // Advice only: the next screen decides. Repeating once more stops.
        const reminder = repeats
          ? " Note: these were the same actions as your last step. Check the new screen to see whether they worked before sending them again. If the task is done, answer instead."
          : "";
        messages.push(message, {
          role: "tool",
          tool_call_id: call.id,
          content: (result || "Executed") + reminder,
        });
      }
      throw Error(`Paused after ${limit} steps.`);
    } catch (e) {
      if (turn.signal.aborted) return;
      this.fail(
        e?.name === "TimeoutError" || e instanceof IncompleteResponseError
          ? this.failure(e)
          : e.message,
      );
    } finally {
      if (this.working === turn) this.working = null;
    }
  }
  failure(error) {
    const text = requestFailure(error);
    const values = { provider: this.constructor.label };
    return (
      this.tr?.(text, values) ?? text.replace("{provider}", values.provider)
    );
  }
  // Accept a correction only while a screen task is running. The note goes
  // to the model with the next screen; nothing runs because of it alone.
  correct(text) {
    const turn = this.turn;
    if (
      typeof text !== "string" ||
      !text.trim() ||
      !turn ||
      turn.signal.aborted ||
      this.working !== turn ||
      this.notes.length >= 5
    )
      return false;
    this.notes.push(text.trim().slice(0, 500));
    return true;
  }
  interrupt() {
    this.turn?.abort();
    this.speech.reset();
    this.cancel();
  }
  close() {
    this.closed = true;
    this.turn?.abort();
    this.speech.reset();
    this.history = [];
  }
  fail(message) {
    if (this.closed) return;
    this.close();
    this.error(message);
  }
}
module.exports = ChatCompletions;
module.exports.maxSteps = maxSteps;
module.exports.taskMinutes = taskMinutes;
module.exports.retryDelay = retryDelay;
