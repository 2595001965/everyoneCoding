export const input = (tools = true) => ({ schemaVersion: 1, messages: [{ role: 'user', content: '请返回中文并调用两个工具' }], tools: tools ? [{ name: 'lookup', description: '查询资料', parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'], additionalProperties: false } }] : [], toolChoice: tools ? 'auto' : 'none' });
export const chat = ({ tools = true, usage = true, finish = tools ? 'tool_calls' : 'stop', done = true, invalid = false } = {}) => {
  const chunk = (delta, finish_reason = null) => ({ id: 'chatcmpl-fixture', object: 'chat.completion.chunk', model: 'same-model', choices: [{ index: 0, delta, finish_reason }] });
  const frames = [chunk({ role: 'assistant', content: '你好' }), chunk({ content: '，世界🙂' })];
  if (tools) frames.push(chunk({ tool_calls: [{ index: 0, id: 'call-one', type: 'function', function: { name: 'lookup', arguments: '{"query":"北' } }, { index: 1, id: 'call-two', type: 'function', function: { name: 'lookup', arguments: '{"query":' } }] }), chunk({ tool_calls: [{ index: 0, function: { arguments: invalid ? '京' : '京"}' } }, { index: 1, function: { arguments: '"上海"}' } }] }));
  frames.push(chunk({}, finish));
  if (usage) frames.push({ id: 'chatcmpl-fixture', choices: [], usage: { prompt_tokens: 12, completion_tokens: 8, total_tokens: 20, prompt_tokens_details: { cached_tokens: 4 }, completion_tokens_details: { reasoning_tokens: 3 } } });
  return frames.map(value => 'data: ' + JSON.stringify(value) + '\r\n\r\n').join('') + (done ? 'data: [DONE]\r\n\r\n' : '');
};
export const responses = ({ tools = true, usage = true, duplicate = false, status = 'completed', invalid = false } = {}) => {
  let sequence = 0; const events = []; const add = (type, data) => { const event = { type, sequence_number: sequence++, ...data }; events.push(event); return event; };
  const message = { id: 'msg-fixture', type: 'message', role: 'assistant', content: [{ type: 'output_text', text: '你好，世界🙂', annotations: [] }], status: 'completed' };
  const one = { id: 'fc-one', type: 'function_call', call_id: 'call-one', name: 'lookup', arguments: '{"query":"北京"}', status: 'completed' }; const two = { ...one, id: 'fc-two', call_id: 'call-two', arguments: '{"query":"上海"}' };
  const base = { id: 'resp-fixture', model: 'same-model', output: [] };
  add('response.created', { response: { ...base, status: 'in_progress' } });
  add('response.output_item.added', { output_index: 0, item: { ...message, content: [], status: 'in_progress' } });
  const text = add('response.output_text.delta', { output_index: 0, content_index: 0, item_id: message.id, delta: '你好，世界🙂' }); if (duplicate) events.push(text);
  add('response.output_text.done', { output_index: 0, content_index: 0, item_id: message.id, text: message.content[0].text }); add('response.output_item.done', { output_index: 0, item: message });
  if (tools) for (const [i, call] of [one, two].entries()) {
    const output_index = i + 1; add('response.output_item.added', { output_index, item: { ...call, arguments: '', status: 'in_progress' } });
    add('response.function_call_arguments.delta', { output_index, item_id: call.id, delta: call.arguments.slice(0, 9) }); add('response.function_call_arguments.delta', { output_index, item_id: call.id, delta: call.arguments.slice(9) });
    add('response.function_call_arguments.done', { output_index, item_id: call.id, arguments: invalid ? '{}' : call.arguments }); add('response.output_item.done', { output_index, item: call });
  }
  add('response.' + status, { response: { ...base, status, output: tools ? [message, one, two] : [message], usage: usage ? { input_tokens: 12, output_tokens: 8, total_tokens: 20, input_tokens_details: { cached_tokens: 4 }, output_tokens_details: { reasoning_tokens: 3 } } : null } });
  return events.map(event => 'event: ' + event.type + '\r\ndata: ' + JSON.stringify(event) + '\r\n\r\n').join('');
};
export async function sendBytes(res, source) { const bytes = Buffer.from(': heartbeat\r\n\r\n' + source); for (let offset = 0; offset < bytes.length; offset++) { if (res.destroyed) return; res.write(bytes.subarray(offset, offset + 1)); if (offset % 64 === 0) await new Promise(resolve => setImmediate(resolve)); } res.end(); }
