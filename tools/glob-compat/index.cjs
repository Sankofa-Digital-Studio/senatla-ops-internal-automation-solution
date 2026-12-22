'use strict';

// Karma 6 reads the old synchronous Glob fields. Archive utilities and
// rimraf still call the callback and sync APIs. Delegate matching to glob 14.
const fs = require('node:fs');
const { glob, globSync, hasMagic } = require('glob-modern');

function optionsFor(pattern, options) {
  if (process.platform !== 'win32' || typeof pattern !== 'string' || !pattern.includes('\\')) {
    return options;
  }
  return { ...options, windowsPathsNoEscape: true };
}

// The previous API returned forward slashes even on Windows.
function legacyPaths(files) {
  return process.platform === 'win32' ? files.map(file => file.replaceAll('\\', '/')) : files;
}

function sync(pattern, options) {
  return legacyPaths(globSync(pattern, optionsFor(pattern, options)));
}

function legacyGlob(pattern, options, callback) {
  if (typeof options === 'function') {
    callback = options;
    options = {};
  }
  if (options?.sync) return sync(pattern, options);
  const result = glob(pattern, optionsFor(pattern, options)).then(legacyPaths);
  if (!callback) return result;
  result.then(files => callback(null, files), callback);
}

class Glob {
  constructor(pattern, options) {
    this.found = sync(pattern, options);
    this.statCache = Object.create(null);
    for (const file of this.found) {
      this.statCache[file] = fs.statSync(require('node:path').resolve(options?.cwd || '.', file));
    }
  }
}

module.exports = Object.assign(legacyGlob, { sync, Glob, hasMagic });
