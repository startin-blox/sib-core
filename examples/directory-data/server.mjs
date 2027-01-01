// Serves the data of the directory example on a local port, without a network
// and without a dependency: the LDP containers of the members and of the
// organisations, the DCAT catalogue of the offerings, and the answers of a
// dataspace connector which lists the offerings of the dataspace.
// Usage: node examples/directory-data/server.mjs [options]
import { once } from 'node:events';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CONTEXT,
  DEFAULT_SEED,
  DEFAULT_SIZES,
  buildDirectory,
  parseOptions,
  parseSeed,
  parseSizes,
} from './generate.mjs';

/** The sources which `--fail` and `--slow` take. */
export const SOURCES = ['members', 'organisations', 'catalogue', 'connector'];
export const DEFAULT_DELAY = 2000;
/** Where a dataspace connector answers a request for a catalogue. */
export const CONNECTOR_PATH = '/management/v3/catalog/request';

/** Only used to read the path of the ids, which are relative to the origin. */
const ORIGIN = 'http://directory.example';

function send(response, status, contentType, body) {
  response.writeHead(status, { 'content-type': contentType });
  response.end(JSON.stringify(body));
}

/** The source which answers a path */
function sourceOf(path) {
  if (path === CONNECTOR_PATH) return 'connector';
  if (path.startsWith('/members/')) return 'members';
  if (path.startsWith('/organisations/')) return 'organisations';
  return 'catalogue';
}

/**
 * Starts the server of the directory, which builds the data it serves with
 * the same seed and the same sizes as the generator.
 *
 * @param {object} [options] - the `organisations`, `members` and `offerings`
 * counts and the `seed` of the data, the `port` to listen on (0 for any free
 * port), the `host`, the `fail` and `slow` sources, and the `delay` in
 * milliseconds of the slow one
 * @returns {Promise<{url: string, directory: object, close: () => Promise<void>}>}
 * the base URL of the server, the documents it serves, and its closing
 */
export async function startServer({
  organisations = DEFAULT_SIZES.organisations,
  members = DEFAULT_SIZES.members,
  offerings = DEFAULT_SIZES.offerings,
  seed = DEFAULT_SEED,
  host = '127.0.0.1',
  port = 0,
  fail,
  slow,
  delay = DEFAULT_DELAY,
} = {}) {
  if (!Number.isFinite(delay) || delay < 0) {
    throw new Error(`--delay must be milliseconds, got ${delay}`);
  }
  for (const [name, source] of [
    ['fail', fail],
    ['slow', slow],
  ]) {
    if (source !== undefined && !SOURCES.includes(source)) {
      throw new Error(
        `--${name} takes one of ${SOURCES.join(', ')}, got ${source}`,
      );
    }
  }
  const directory = buildDirectory({ organisations, members, offerings, seed });
  /** The resources of the containers, by path: `/members/12/` */
  const resources = new Map();
  for (const container of [directory.members, directory.organisations]) {
    for (const resource of container['ldp:contains']) {
      resources.set(new URL(resource['@id'], ORIGIN).pathname, resource);
    }
  }

  /** What a request on a path gets: a status, a content type and a body */
  const route = (path, method) => {
    if (method === 'POST' && path === CONNECTOR_PATH) {
      return {
        status: 200,
        type: 'application/json',
        body: directory.connector,
      };
    }
    if (method !== 'GET') {
      return {
        status: 405,
        type: 'application/json',
        body: { error: `${method} is not allowed on ${path}` },
      };
    }
    if (path === '/members/' || path === '/organisations/') {
      const container = directory[path.slice(1, -1)];
      return { status: 200, type: 'application/ld+json', body: container };
    }
    if (path === '/catalogue') {
      return {
        status: 200,
        type: 'application/ld+json',
        body: directory.catalogue,
      };
    }
    const resource = resources.get(path);
    if (resource) {
      const body = { '@context': CONTEXT, ...resource };
      return { status: 200, type: 'application/ld+json', body };
    }
    return {
      status: 404,
      type: 'application/json',
      body: { error: `${path} not found` },
    };
  };

  const server = createServer(async (request, response) => {
    const path = new URL(request.url, ORIGIN).pathname;
    // The data is meant to be read from a page, which may be served elsewhere
    response.setHeader('access-control-allow-origin', '*');
    response.setHeader('access-control-allow-methods', 'GET, POST, OPTIONS');
    response.setHeader('access-control-allow-headers', '*');
    // A body which is not read keeps the request open
    request.resume();
    if (request.method === 'OPTIONS') {
      response.writeHead(204).end();
      return;
    }

    const source = sourceOf(path);
    if (slow === source) {
      await new Promise(done => setTimeout(done, delay));
    }
    if (fail === source) {
      send(response, 500, 'application/json', {
        error: `The ${source} source fails on purpose`,
      });
      return;
    }
    const { status, type, body } = route(path, request.method);
    send(response, status, type, body);
  });

  server.listen(port, host);
  await once(server, 'listening');
  return {
    url: `http://${host}:${server.address().port}`,
    directory,
    close: () => {
      server.closeAllConnections();
      return new Promise(done => server.close(done));
    },
  };
}

// Only when run directly: the specs import the function.
if (resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const options = parseOptions(process.argv.slice(2));
  try {
    const server = await startServer({
      ...parseSizes(options),
      seed: parseSeed(options),
      port: Number(options.port ?? 0),
      fail: options.fail,
      slow: options.slow,
      delay: Number(options.delay ?? DEFAULT_DELAY),
    });
    console.log(`The directory is served on ${server.url}`);
    console.log(`  ${server.url}/members/`);
    console.log(`  ${server.url}/organisations/`);
    console.log(`  ${server.url}/catalogue`);
    console.log(`  POST ${server.url}${CONNECTOR_PATH}`);
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
