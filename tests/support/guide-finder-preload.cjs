// Offline test runs only. Lets the compiled patch files run under plain Node:
//   - `*.module.css` imports resolve to an object whose class names are themselves;
//   - the app's `@/` import alias resolves to the build directory (GF_BUILD);
//   - next/headers, next/navigation and next/link are replaced by small stand-ins,
//     because the real ones only work inside a running Next server.
// None of this is part of the patch.
const Module = require('node:module');
const path = require('node:path');
const React = require('react');

const cssModule = new Proxy({}, { get: (_target, key) => (key === '__esModule' ? false : String(key)) });

const stubs = {
  // The request headers a page would see. Tests set globalThis.__GF_HEADERS__ to change them.
  'next/headers': { headers: async () => new Headers(globalThis.__GF_HEADERS__ ?? { 'x-forwarded-for': '198.51.100.44' }) },
  'next/navigation': {
    notFound() {
      const error = new Error('NEXT_HTTP_ERROR_FALLBACK;404');
      error.digest = 'NEXT_HTTP_ERROR_FALLBACK;404';
      throw error;
    },
  },
  'next/link': { __esModule: true, default: ({ href, children, ...rest }) => React.createElement('a', { href, ...rest }, children) },
};

const resolve = Module._resolveFilename;
Module._resolveFilename = function (request, ...rest) {
  if (request.startsWith('@/') && process.env.GF_BUILD) return resolve.call(this, path.join(process.env.GF_BUILD, request.slice(2)), ...rest);
  return resolve.call(this, request, ...rest);
};
const load = Module._load;
Module._load = function (request, ...rest) {
  if (request.endsWith('.module.css')) return cssModule;
  return Object.prototype.hasOwnProperty.call(stubs, request) ? stubs[request] : load.call(this, request, ...rest);
};
