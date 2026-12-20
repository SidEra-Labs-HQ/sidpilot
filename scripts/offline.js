// Cut this process off from the internet, like a PC without Wi-Fi. Only this
// PC still answers: loopback addresses (the local models on 127.0.0.1) and
// named pipes. Every blocked attempt is recorded, so a run can show what
// tried to go online.
//
//   const { goOffline } = require("./offline");
//   const network = goOffline();
//   ...
//   network.blocked     // ["api.example.com", ...] in the order tried
//   network.restore()
//
// Covers fetch, http, https, tls, net and dns.lookup in this Node process.
// Child processes and Chromium's own network stack are not covered.
const dns = require("node:dns");
const net = require("node:net");

// Hosts on this PC. Anything else, names included, is the internet.
function onThisPc(host) {
  const h = String(host ?? "")
    .replace(/^\[|\]$/g, "")
    .toLowerCase();
  if (h === "" || h === "localhost" || h.endsWith(".localhost")) return true;
  if (h === "::1" || h === "0:0:0:0:0:0:0:1") return true;
  return /^(?:::ffff:)?127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(h);
}

// The host a Socket#connect call is for, or null for a pipe or socket path.
function hostOf(args) {
  // net.connect passes its already normalized [options, callback] array.
  const first = Array.isArray(args[0]) ? args[0][0] : args[0];
  if (first && typeof first === "object")
    return first.path ? null : (first.host ?? "localhost");
  if (typeof first === "string" && !/^\d+$/.test(first)) return null;
  return typeof args[1] === "string" ? args[1] : "localhost";
}

function goOffline() {
  const blocked = [];
  const refuse = (host, code = "ENETUNREACH") => {
    blocked.push(String(host));
    return Object.assign(new Error(`Offline: ${host} is not on this PC.`), {
      code,
    });
  };

  const realFetch = globalThis.fetch;
  globalThis.fetch = function fetch(input, init) {
    let host = null;
    try {
      host = new URL(
        typeof Request !== "undefined" && input instanceof Request
          ? input.url
          : String(input),
      ).hostname;
    } catch {
      // Not a URL: the real fetch rejects it the usual way.
    }
    if (host !== null && !onThisPc(host))
      return Promise.reject(
        new TypeError("fetch failed", { cause: refuse(host) }),
      );
    return realFetch.call(this, input, init);
  };

  const realConnect = net.Socket.prototype.connect;
  net.Socket.prototype.connect = function connect(...args) {
    const host = hostOf(args);
    if (host !== null && !onThisPc(host)) {
      const error = refuse(host);
      process.nextTick(() => this.destroy(error));
      return this;
    }
    return realConnect.apply(this, args);
  };

  const realLookup = dns.lookup;
  dns.lookup = function lookup(hostname, options, callback) {
    if (typeof options === "function") [options, callback] = [{}, options];
    if (!onThisPc(hostname)) {
      process.nextTick(callback, refuse(hostname, "ENOTFOUND"));
      return {};
    }
    return realLookup.call(this, hostname, options, callback);
  };
  const realPromiseLookup = dns.promises.lookup;
  dns.promises.lookup = async function lookup(hostname, options) {
    if (!onThisPc(hostname)) throw refuse(hostname, "ENOTFOUND");
    return realPromiseLookup.call(this, hostname, options);
  };

  return {
    blocked,
    restore() {
      globalThis.fetch = realFetch;
      net.Socket.prototype.connect = realConnect;
      dns.lookup = realLookup;
      dns.promises.lookup = realPromiseLookup;
    },
  };
}

module.exports = { goOffline, onThisPc };
