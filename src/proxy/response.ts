import { pipeline } from 'node:stream/promises';
import { stripHeaders } from './headers';

type Usage = Partial<Record<'cached_tokens' | 'input_tokens' | 'prompt_tokens' | 'output_tokens' | 'completion_tokens', number>> & { failed?: boolean };

// Extract the latest token counts incrementally by keeping only a short tail across SSE chunks.
function usageTracker() {
  let tail = '';
  const usage: Usage = {};
  return {
    usage,
    read(chunk) {
      const text = tail + chunk.toString('latin1');
      const fields = /"(cached_tokens|input_tokens|prompt_tokens|output_tokens|completion_tokens)"\s*:\s*(\d+)(?=\s*[,}])/g;
      for (const match of text.matchAll(fields)) usage[match[1]] = Number(match[2]);
      if (/^event:[ \t]*(?:response\.failed|error)\r?\n/m.test(text)) usage.failed = true;
      tail = text.slice(-128);
    },
  };
}

async function relayResponse(upRes, clientRes) {
  const tracker = usageTracker();
  clientRes.writeHead(upRes.statusCode, stripHeaders(upRes.headers));
  const type = upRes.headers['content-type'] || '';
  if (type.includes('text/event-stream')) clientRes.flushHeaders();
  if (!upRes.headers['content-encoding'] && (!type || /json|event-stream/i.test(type))) {
    upRes.on('data', tracker.read);
  }
  // The pipeline pauses the upstream when the client falls behind and closes the other side on error.
  await pipeline(upRes, clientRes);
  return tracker.usage;
}

function formatUsage(usage: Usage) {
  if (usage.cached_tokens == null) return '';
  return ' | input:' + (usage.input_tokens ?? usage.prompt_tokens ?? '-') + ' cached:' + usage.cached_tokens +
    ' output:' + (usage.output_tokens ?? usage.completion_tokens ?? '-');
}

export { relayResponse, formatUsage };
