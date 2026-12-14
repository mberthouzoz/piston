// Calls to the server API (/api/…): JSON, X-Piston header, same-site session cookie.

export class ApiError extends Error {
  constructor(status, code, details = {}) {
    super(code);
    this.statut = status;
    this.code = code;
    this.details = details;
  }
}

/** Returns `call(method, path, body?)`; `fetchFn` is replaced in tests. */
export function createApi(base = "", fetchFn = (...a) => globalThis.fetch(...a)) {
  return async function call(method, path, body) {
    const init = { method: method, headers: { "X-Piston": "1" }, credentials: "same-origin", cache: "no-store" };
    if (body !== undefined) {
      init.headers["Content-Type"] = "application/json";
      init.body = JSON.stringify(body);
    }
    let response;
    try {
      response = await fetchFn(base + "/api" + path, init);
    } catch {
      throw new ApiError(0, "reseau");
    }
    const text = await response.text();
    let json = null;
    if (text) {
      try {
        json = JSON.parse(text);
      } catch {
        json = null;
      }
    }
    if (!response.ok) {
      throw new ApiError(response.status, (json && json.erreur) || "inconnue", json || {});
    }
    return json;
  };
}
