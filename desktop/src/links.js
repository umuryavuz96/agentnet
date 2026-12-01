// Which addresses stay in the app and which go to the default apps.
const parse = (url) => { try { return new URL(url); } catch { return null; } };

const sameOrigin = (url, origin) => parse(url)?.origin === parse(origin)?.origin && parse(url)?.origin !== "null";

/** Only web and mail links leave the app: never file:, javascript: or another app's own scheme. */
const isExternal = (url) => ["http:", "https:", "mailto:"].includes(parse(url)?.protocol);

module.exports = { isExternal, sameOrigin };
