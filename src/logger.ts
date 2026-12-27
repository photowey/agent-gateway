import fs from 'node:fs';
import path from 'node:path';
import { createRotatingLog } from './rotating-log';
import { DEFAULT_LOG_LIMIT } from './config/defaults';

export type LogEntry = { time: string; msg: string };

function logPaths(home) {
  const directory = path.join(home, 'logs');
  return {
    directory,
    output: path.join(directory, 'gateway.log'),
    error: path.join(directory, 'gateway.err.log'),
  };
}

function createProcessLogger(home: string, redirected: boolean) {
  if (redirected) return console;

  const files = logPaths(home);
  fs.mkdirSync(files.directory, { recursive: true, mode: 0o700 });
  fs.closeSync(fs.openSync(files.error, 'a', 0o600));
  const errors = createRotatingLog(files.error, () => DEFAULT_LOG_LIMIT);
  return { log: console.log, error: (message: string) => {
    console.error(message);
    errors.write('[' + localTime(new Date()) + '] ' + message.replace(/[\r\n]/g, ' '));
  } };
}

function localTime(d) {
  const pad = n => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) +
    ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
}

function createLogger(write: (line: string) => void = console.log, getLimit = () => DEFAULT_LOG_LIMIT, home?: string) {
  const archive = home ? createRotatingLog(logPaths(home).output, getLimit) : undefined;
  const entries: LogEntry[] = [];
  for (const line of archive?.recent() ?? []) {
    const match = /^\[(.{19})\] (.*)$/.exec(line);
    if (match) entries.push({ time: match[1], msg: match[2] });
  }

  function log(message: string, maxLength = 1000) {
    const entry = { time: localTime(new Date()), msg: message.replace(/[\r\n]/g, ' ').slice(0, maxLength) };
    entries.push(entry);
    if (entries.length > getLimit()) entries.splice(0, entries.length - getLimit());
    const line = '[' + entry.time + '] ' + entry.msg;
    archive?.write(line);
    write(line);
  }

  function recent(count: number) {
    const limit = getLimit();
    const n = Number.isInteger(count) && count > 0 ? Math.min(count, limit) : limit;
    return entries.slice(-n);
  }

  return { log, recent };
}

export { createLogger, logPaths, createProcessLogger };
