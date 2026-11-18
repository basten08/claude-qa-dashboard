const express = require("express");

// Express 4 tidak menangkap error dari handler async -> satu request buruk bisa mematikan proses.
// Router ini membungkus semua handler supaya rejection diteruskan ke error handler di app.js.
function wrapAsync(target) {
  for (const method of ["get", "post", "put", "delete"]) {
    const original = target[method].bind(target);
    target[method] = (...args) => {
      if (method === "get" && args.length === 1) return original(...args); // app.get("setting")
      const [path, ...handlers] = args;
      return original(path, ...handlers.map((h) => (typeof h === "function"
        ? (req, res, next) => Promise.resolve(h(req, res, next)).catch(next)
        : h)));
    };
  }
  return target;
}

function createRouter() {
  return wrapAsync(express.Router());
}

module.exports = { wrapAsync, createRouter };
