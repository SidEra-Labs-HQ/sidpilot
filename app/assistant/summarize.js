// Summaries of the document in front (a PDF, page or file), written by the
// local small model. Long text is read in parts: short notes per part, then
// one summary from the notes.
const { browsers } = require("./browser");

// Programs whose text may be selected and copied for a summary: browsers
// (their PDF viewer and pages), PDF readers and plain document editors.
const readers = new Set([
  ...Object.values(browsers).map((b) => b.exe),
  "acrobat.exe",
  "acrord32.exe",
  "sumatrapdf.exe",
  "foxitpdfreader.exe",
  "foxitreader.exe",
  "pdfxedit.exe",
  "notepad.exe",
  "winword.exe",
  "wordpad.exe",
]);

function parts(text, size) {
  const out = [];
  let rest = String(text)
    .replace(/\r/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  while (rest) {
    if (rest.length <= size) {
      out.push(rest);
      break;
    }
    // Cut at a paragraph or sentence end near the limit.
    let cut = rest.lastIndexOf("\n\n", size);
    if (cut < size / 2) cut = rest.lastIndexOf(". ", size) + 1;
    if (cut < size / 2) cut = size;
    out.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  return out;
}

const NOTES =
  "Write 3 to 6 short bullet points with the key facts, numbers and conclusions in this part of a document. Use only what the text says.";
const SUMMARY =
  "Write a clear summary of a document from the notes below: first a 2 to 3 sentence overview, then the key points as short bullets. Use only what the notes say.";

// { summary, partsRead, partsTotal }
async function summarize(
  text,
  {
    ask,
    signal = new AbortController().signal,
    progress = () => {},
    size = 6000,
    most = 10,
  },
) {
  const all = parts(text, size);
  if (!all.length) throw Error("There was no text to summarize.");
  const read = all.slice(0, most);
  if (read.length === 1) {
    progress("Summarizing…");
    return {
      summary: await ask(SUMMARY, read[0], signal),
      partsRead: 1,
      partsTotal: all.length,
    };
  }
  const notes = [];
  for (const [i, part] of read.entries()) {
    signal.throwIfAborted();
    progress(`Reading part ${i + 1} of ${read.length}…`);
    notes.push(await ask(NOTES, part, signal));
  }
  signal.throwIfAborted();
  progress("Writing the summary…");
  const summary = await ask(SUMMARY, notes.join("\n\n"), signal);
  return { summary, partsRead: read.length, partsTotal: all.length };
}

module.exports = { summarize, parts, readers };
