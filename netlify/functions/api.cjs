const serverless = require('serverless-http');
const { default: app } = require('../../dist/index.js');

const handler = serverless(app);
const FUNCTION_PREFIX = '/.netlify/functions/api';

exports.handler = async (event, context) => {
  // Netlify may report the function path instead of the original request
  // path after a redirect — normalize so Express sees /api/* and /health.
  let path = event.path ?? event.rawPath ?? '/';
  if (path.includes(FUNCTION_PREFIX)) {
    path = path.slice(path.indexOf(FUNCTION_PREFIX) + FUNCTION_PREFIX.length) || '/';
    if (!path.startsWith('/')) path = '/' + path;
  }
  return handler({ ...event, path, rawPath: path }, context);
};
