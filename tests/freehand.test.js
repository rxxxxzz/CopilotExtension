// Run with: node --test tests/
// 只测试 freehand.js 的核心逻辑（不加载 Chrome 扩展环境）。
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const FreeHand = require('../freehand.js');

const sseText = [
  'data: {"choices":[{"delta":{"reasoning_content":"先想一想"}}]}\n\n',
  'data: {"choices":[{"delta":{"content":"好的，"}}]}\n\n',
  'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_1","type":"function","function":{"name":"browser","arguments":"{\\"action\\":\\"re"}}]}}]}\n\n',
  'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"ad\\"}"}}]}}]}\n\n',
  'data: {"choices":[{"delta":{},"finish_reason":"tool_calls"}]}\n\n',
  'data: {"choices":[],"usage":{"prompt_tokens":100,"completion_tokens":20,"total_tokens":120,"prompt_cache_hit_tokens":30}}\n\n',
  'data: [DONE]\n\n'
].join('');

function anthropicSse(events) {
  return events.map((event) =>
    'event: ' + event.type + '\n' +
    'data: ' + JSON.stringify(event) + '\n\n'
  ).join('');
}

function consume(text, size) {
  const parser = new FreeHand.SseParser();
  const acc = FreeHand.createCompletionAccumulator();
  const textParts = [];
  const reasoningParts = [];
  let done = false;
  const handle = (data) => {
    if (data.trim() === '[DONE]') { done = true; return; }
    const chunk = FreeHand.applyCompletionChunk(acc, JSON.parse(data));
    if (chunk.text) textParts.push(chunk.text);
    if (chunk.reasoning) reasoningParts.push(chunk.reasoning);
  };
  for (let i = 0; i < text.length; i += size) {
    for (const data of parser.feed(text.slice(i, i + size))) handle(data);
  }
  for (const data of parser.flush()) handle(data);
  return { acc, done, textParts, reasoningParts };
}

test('SSE parser and chunk accumulator rebuild text, reasoning and streamed tool calls', () => {
  for (const size of [1, 7, 23, 4096]) {
    const { acc, done, textParts, reasoningParts } = consume(sseText, size);
    assert.equal(done, true);
    assert.equal(acc.content, '好的，');
    assert.equal(acc.reasoning, '先想一想');
    assert.deepEqual(textParts, ['好的，']);
    assert.deepEqual(reasoningParts, ['先想一想']);
    assert.equal(acc.finishReason, 'tool_calls');
    assert.equal(acc.usage.total_tokens, 120);
    const calls = FreeHand.finalizeToolCalls(acc, 'call_0');
    assert.equal(calls.length, 1);
    assert.equal(calls[0].id, 'call_1');
    assert.equal(calls[0].function.name, 'browser');
    assert.equal(calls[0].function.arguments, '{"action":"read"}');
  }
});

test('DeepSeek request carries auth, stream options and both tools', () => {
  const request = FreeHand.buildDeepSeekRequest({
    apiKey: 'sk-test',
    model: 'deepseek-chat',
    messages: [{ role: 'user', content: 'hi' }]
  });
  assert.equal(request.url, 'https://api.deepseek.com/v1/chat/completions');
  assert.equal(request.headers.Authorization, 'Bearer sk-test');
  assert.equal(request.headers['Content-Type'], 'application/json');
  assert.equal(request.body.stream, true);
  assert.deepEqual(request.body.stream_options, { include_usage: true });
  assert.deepEqual(request.body.tools.map((tool) => tool.function.name), ['browser', 'context']);
  assert.equal(request.body.tool_choice, 'auto');
});

test('Anthropic request maps messages and tools to the Messages API', () => {
  const editable = [
    { role: 'user', content: 'Task' },
    {
      role: 'assistant',
      content: '先查一下',
      tool_calls: [{ id: 'c1', type: 'function', function: { name: 'browser', arguments: '{"action":"read"}' } }]
    },
    { role: 'tool', tool_call_id: 'c1', content: 'page text' },
    { role: 'user', content: '[freehand] turn 1' }
  ];
  const request = FreeHand.buildAnthropicRequest({
    apiKey: 'sk-test',
    model: 'deepseek-flash',
    messages: [{ role: 'system', content: 'You are the agent.' }, ...editable],
    tools: FreeHand.TOOLS,
    webSearchEnabled: true
  });
  assert.equal(request.url, 'https://api.deepseek.com/anthropic/v1/messages');
  assert.equal(request.headers['x-api-key'], 'sk-test');
  assert.equal(request.headers['anthropic-version'], '2023-06-01');
  assert.equal(request.body.system, 'You are the agent.');
  assert.equal(request.body.stream, true);
  assert.deepEqual(request.body.tools.map((tool) => tool.name), ['browser', 'context', 'web_search']);
  assert.ok(request.body.tools[0].input_schema);
  assert.equal(request.body.tools[0].type, undefined);
  assert.equal(request.body.tools[2].type, 'web_search_20250305');
  assert.deepEqual(request.body.messages.map((message) => message.role), ['user', 'assistant', 'user']);
  assert.deepEqual(request.body.messages[1].content[1], {
    type: 'tool_use',
    id: 'c1',
    name: 'browser',
    input: { action: 'read' }
  });
  const results = request.body.messages[2].content;
  assert.equal(results[0].type, 'tool_result');
  assert.equal(results[0].tool_use_id, 'c1');
  assert.equal(results[0].content, 'page text');
  assert.equal(results[1].type, 'text');
  assert.match(results[1].text, /^\[freehand\] turn 1/);

  const withoutSearch = FreeHand.buildAnthropicRequest({
    apiKey: 'sk-test',
    messages: [{ role: 'user', content: 'hi' }],
    tools: FreeHand.TOOLS
  });
  assert.deepEqual(withoutSearch.body.tools.map((tool) => tool.name), ['browser', 'context']);
});

test('Anthropic content blocks round-trip, but context.replace rebuilds from the edited text', () => {
  const raw = [
    { type: 'thinking', thinking: '想', signature: 'sig' },
    { type: 'text', text: '原答案', citations: [{ type: 'web_search_result_location', url: 'https://example.com' }] },
    { type: 'server_tool_use', id: 'srvtoolu_1', name: 'web_search', input: { query: 'x' } },
    { type: 'web_search_tool_result', tool_use_id: 'srvtoolu_1', content: [] },
    { type: 'tool_use', id: 'toolu_1', name: 'browser', input: { action: 'read' } }
  ];
  const call = { id: 'toolu_1', type: 'function', function: { name: 'browser', arguments: '{"action":"read"}' } };
  const messages = FreeHand.toAnthropicMessages([
    { role: 'user', content: 'hi' },
    { role: 'assistant', content: '原答案', tool_calls: [call], anthropicContent: raw }
  ]);
  assert.deepEqual(messages[1].content, raw);

  const editable = [
    { role: 'user', content: 'hi' },
    { role: 'assistant', content: '原答案', tool_calls: [call], anthropicContent: JSON.parse(JSON.stringify(raw)) },
    { role: 'tool', tool_call_id: 'toolu_1', content: 'ok' }
  ];
  FreeHand.applyContextTool(editable, { action: 'replace', index: 1, content: '改过的摘要' });
  assert.equal(editable[1].content, '改过的摘要');
  assert.equal(editable[1].anthropicContent, undefined);
  const rebuilt = FreeHand.toAnthropicMessages([editable[1]]);
  assert.equal(rebuilt[0].content[0].text, '改过的摘要');
  assert.equal(rebuilt[0].content[1].type, 'tool_use');
});

test('Anthropic stream events accumulate thinking, text, tool calls and usage', () => {
  const events = [
    { type: 'message_start', message: { model: 'deepseek-flash', usage: { input_tokens: 30, cache_read_input_tokens: 5, output_tokens: 1 } } },
    { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: '先想' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'sig' } },
    { type: 'content_block_stop', index: 0 },
    { type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } },
    { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: '好的' } },
    { type: 'content_block_stop', index: 1 },
    { type: 'content_block_start', index: 2, content_block: { type: 'tool_use', id: 'toolu_1', name: 'browser', input: {} } },
    { type: 'content_block_delta', index: 2, delta: { type: 'input_json_delta', partial_json: '{"action":' } },
    { type: 'content_block_delta', index: 2, delta: { type: 'input_json_delta', partial_json: '"read"}' } },
    { type: 'content_block_stop', index: 2 },
    { type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { input_tokens: 30, cache_read_input_tokens: 5, output_tokens: 12 } },
    { type: 'message_stop' }
  ];
  const text = anthropicSse(events);
  for (const size of [1, 19, 4096]) {
    const parser = new FreeHand.SseParser();
    const acc = FreeHand.createCompletionAccumulator();
    const textParts = [];
    let stopped = false;
    const handle = (data) => {
      const payload = JSON.parse(data);
      if (payload.type === 'message_stop') stopped = true;
      const chunk = FreeHand.applyAnthropicStreamEvent(acc, payload);
      if (chunk.text) textParts.push(chunk.text);
    };
    for (let index = 0; index < text.length; index += size) {
      for (const data of parser.feed(text.slice(index, index + size))) handle(data);
    }
    for (const data of parser.flush()) handle(data);

    assert.equal(stopped, true);
    assert.equal(acc.content, '好的');
    assert.equal(acc.reasoning, '先想');
    assert.equal(textParts.join(''), '好的');
    assert.equal(acc.finishReason, 'tool_calls');
    assert.equal(acc.toolCalls.length, 1);
    assert.equal(acc.toolCalls[0].id, 'toolu_1');
    assert.equal(acc.toolCalls[0].function.name, 'browser');
    assert.equal(acc.toolCalls[0].function.arguments, '{"action":"read"}');
    assert.equal(acc.contentBlocks[0].signature, 'sig');
    assert.deepEqual(acc.contentBlocks[2].input, { action: 'read' });
    assert.deepEqual(FreeHand.normalizeAnthropicUsage(acc.usage), {
      promptTokens: 35,
      completionTokens: 12,
      totalTokens: 47,
      cachedTokens: 5,
      reasoningTokens: 0
    });
  }
});

test('system prompt leaves observation and decisions to the model and forbids unchanged repeats', () => {
  const prompt = FreeHand.SYSTEM_PROMPT;
  assert.match(prompt, /You decide what to observe and what to do next/);
  assert.match(prompt, /Do not repeat the same call unchanged/);
});

test('context tool lists, replaces and drops messages; repair keeps tool-call pairing valid', () => {
  const editable = [
    { role: 'user', content: 'Task' },
    {
      role: 'assistant',
      content: '',
      tool_calls: [{ id: 'c1', type: 'function', function: { name: 'browser', arguments: '{"action":"read"}' } }]
    },
    { role: 'tool', tool_call_id: 'c1', content: 'x'.repeat(5000) },
    { role: 'assistant', content: 'Done' }
  ];

  const list = JSON.parse(FreeHand.applyContextTool(editable, { action: 'list' }).output);
  assert.equal(list.count, 4);
  assert.equal(list.messages[2].index, 2);
  assert.equal(list.messages[2].chars, 5000);
  assert.equal(list.messages[2].preview.length, 160);
  assert.deepEqual(list.messages[1].tool_calls, ['browser']);

  const replaced = FreeHand.applyContextTool(editable, { action: 'replace', index: 2, content: 'summary' });
  assert.equal(replaced.state, 'done');
  assert.equal(editable[2].content, 'summary');
  assert.equal(editable[2].tool_call_id, 'c1');

  const refused = FreeHand.applyContextTool(editable, { action: 'replace', index: 99, content: 'nope' });
  assert.equal(refused.state, 'error');

  const dropped = FreeHand.applyContextTool(editable, { action: 'drop', indices: [2, 0, 99] });
  assert.equal(dropped.state, 'done');
  assert.equal(editable.length, 3);
  assert.equal(editable[0].role, 'user');
  assert.ok(JSON.parse(dropped.output).skipped.includes(0));

  const repaired = FreeHand.repairEditableMessages(editable);
  assert.equal(repaired.length, 4);
  assert.equal(repaired[2].role, 'tool');
  assert.equal(repaired[2].tool_call_id, 'c1');
  assert.match(repaired[2].content, /omitted/);
});

test('repairEditableMessages removes orphan tool results and empty assistants', () => {
  const repaired = FreeHand.repairEditableMessages([
    { role: 'user', content: 'task' },
    { role: 'tool', tool_call_id: 'orphan', content: 'x' },
    { role: 'assistant', content: '' },
    {
      role: 'assistant',
      content: 'checking',
      tool_calls: [{ id: 'a', type: 'function', function: { name: 'browser', arguments: '{}' } }]
    },
    { role: 'tool', tool_call_id: 'a', content: 'ok' }
  ]);
  assert.deepEqual(repaired.map((m) => m.role), ['user', 'assistant', 'tool']);
  assert.equal(repaired[2].tool_call_id, 'a');
});

test('runFreeHandAgent executes a browser tool call and streams the final answer', async () => {
  const requests = [];
  const responses = [
    new Response([
      'data: {"choices":[{"delta":{"reasoning_content":"先读取页面"}}]}\n\n',
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_1","type":"function","function":{"name":"browser","arguments":"{\\"action\\":\\"read\\"}"}}]}}]}\n\n',
      'data: {"choices":[{"delta":{},"finish_reason":"tool_calls"}]}\n\n',
      'data: {"choices":[],"usage":{"prompt_tokens":50,"completion_tokens":10,"total_tokens":60}}\n\n',
      'data: [DONE]\n\n'
    ].join(''), { status: 200 }),
    new Response([
      'data: {"choices":[{"delta":{"content":"根据页面，答案是 42。"}}]}\n\n',
      'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n',
      'data: {"choices":[],"usage":{"prompt_tokens":80,"completion_tokens":12,"total_tokens":92}}\n\n',
      'data: [DONE]\n\n'
    ].join(''), { status: 200 })
  ];
  let responseIndex = 0;
  const fetchImpl = async (url, init) => {
    requests.push({ url, init, body: JSON.parse(init.body) });
    return responses[responseIndex++];
  };

  const events = [];
  const result = await FreeHand.runFreeHandAgent({
    apiKey: 'sk-test',
    model: 'deepseek-chat',
    conversation: [{ role: 'user', content: '这个页面说了什么？' }],
    executeBrowser: async (args) => {
      events.push(['browser', args]);
      return { state: 'done', summary: '读取当前网页', output: 'URL: https://example.com\nTitle: Example\nPage text ...' };
    },
    onText: (delta, all) => events.push(['text', delta, all]),
    onToolStart: (step) => events.push(['start', step.id, step.label, step.detail]),
    onToolEnd: (step) => events.push(['end', step.id, step.state, step.summary]),
    onNote: (note) => events.push(['note', note.turn, note.contextChars, note.totalTokens]),
    fetchImpl
  });

  assert.equal(requests.length, 2);
  assert.equal(requests[0].url, 'https://api.deepseek.com/v1/chat/completions');
  assert.equal(requests[0].init.headers.Authorization, 'Bearer sk-test');
  assert.equal(requests[0].body.model, 'deepseek-chat');
  assert.equal(requests[0].body.messages[0].role, 'system');
  assert.match(requests[0].body.messages[0].content, /browser/);
  assert.match(requests[0].body.messages[0].content, /context/);

  const second = requests[1].body.messages;
  const assistant = second.find((message) => message.role === 'assistant');
  assert.equal(assistant.tool_calls[0].id, 'call_1');
  assert.equal(assistant.reasoning_content, '先读取页面');
  const toolMessage = second.find((message) => message.role === 'tool');
  assert.equal(toolMessage.tool_call_id, 'call_1');
  assert.match(toolMessage.content, /Page text/);
  assert.match(second[second.length - 1].content, /^\[freehand\] turn 1/);

  assert.equal(result.turns, 2);
  assert.equal(result.content, '根据页面，答案是 42。');
  assert.equal(result.finalContent, '根据页面，答案是 42。');
  assert.equal(result.usage.totalTokens, 152);
  assert.equal(result.usage.promptTokens, 130);
  assert.equal(result.usage.completionTokens, 22);

  assert.ok(events.some((event) => event[0] === 'browser' && event[1].action === 'read'));
  assert.ok(events.some((event) => event[0] === 'start' && event[2] === '读取当前网页'));
  assert.ok(events.some((event) => event[0] === 'end' && event[2] === 'done'));
  assert.ok(events.some((event) => event[0] === 'note' && event[1] === 1));
  assert.equal(events.filter((event) => event[0] === 'text').map((event) => event[1]).join(''), '根据页面，答案是 42。');
});

test('runFreeHandAgent can use the context tool between tool turns', async () => {
  const requests = [];
  const responses = [
    new Response([
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_ctx","type":"function","function":{"name":"context","arguments":"{\\"action\\":\\"list\\"}"}}]}}]}\n\n',
      'data: {"choices":[{"delta":{},"finish_reason":"tool_calls"}]}\n\n',
      'data: [DONE]\n\n'
    ].join(''), { status: 200 }),
    new Response([
      'data: {"choices":[{"delta":{"content":"列表里有 1 条消息。"}}]}\n\n',
      'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n',
      'data: [DONE]\n\n'
    ].join(''), { status: 200 })
  ];
  let index = 0;
  const result = await FreeHand.runFreeHandAgent({
    apiKey: 'sk-test',
    conversation: [{ role: 'user', content: '看看上下文' }],
    executeBrowser: async () => { throw new Error('browser should not run'); },
    fetchImpl: async (url, init) => {
      requests.push(JSON.parse(init.body));
      return responses[index++];
    }
  });
  assert.equal(result.content, '列表里有 1 条消息。');
  const toolMessage = requests[1].messages.find((message) => message.role === 'tool');
  const listing = JSON.parse(toolMessage.content);
  assert.equal(listing.action, 'list');
  assert.equal(listing.count, 2);
  assert.equal(listing.messages[0].role, 'user');
  assert.equal(listing.messages[1].role, 'assistant');
  assert.deepEqual(listing.messages[1].tool_calls, ['context']);
});

test('runFreeHandAgent stops at the caller-supplied maxSteps', async () => {
  const toolResponse = [
    'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_loop","type":"function","function":{"name":"browser","arguments":"{\\"action\\":\\"read\\"}"}}]}}]}\n\n',
    'data: {"choices":[{"delta":{},"finish_reason":"tool_calls"}]}\n\n',
    'data: [DONE]\n\n'
  ].join('');
  let fetches = 0;
  let browserCalls = 0;
  const result = await FreeHand.runFreeHandAgent({
    apiKey: 'sk-test',
    conversation: [{ role: 'user', content: 'loop' }],
    maxSteps: 2,
    executeBrowser: async () => {
      browserCalls += 1;
      return { state: 'done', summary: 'read', output: 'ok' };
    },
    fetchImpl: async () => {
      fetches += 1;
      return new Response(toolResponse, { status: 200 });
    }
  });
  assert.equal(fetches, 2);
  assert.equal(browserCalls, 2);
  assert.equal(result.turns, 2);
  assert.equal(result.stoppedReason, 'max_steps');
  assert.equal(result.finishReason, 'tool_calls');
});

test('runFreeHandAgent surfaces an HTTP error and respects an aborted signal', async () => {
  await assert.rejects(
    () => FreeHand.runFreeHandAgent({
      apiKey: 'sk-test',
      conversation: [{ role: 'user', content: 'hi' }],
      executeBrowser: async () => ({ state: 'done', output: '' }),
      fetchImpl: async () => new Response('{"error":{"message":"bad key"}}', { status: 401 })
    }),
    /API Key 无效/
  );

  const controller = new AbortController();
  controller.abort();
  await assert.rejects(
    () => FreeHand.runFreeHandAgent({
      apiKey: 'sk-test',
      conversation: [{ role: 'user', content: 'hi' }],
      executeBrowser: async () => ({ state: 'done', output: '' }),
      signal: controller.signal,
      fetchImpl: async () => { throw new Error('fetch should not be called after abort'); }
    }),
    (error) => error.name === 'AbortError'
  );
});

test('prepareConversation merges consecutive roles and drops empty/tool entries', () => {
  const conversation = FreeHand.prepareConversation([
    { role: 'user', content: 'one' },
    { role: 'user', content: 'two' },
    { role: 'assistant', content: '' },
    { role: 'assistant', content: 'answer' },
    { role: 'tool', content: 'ignored' }
  ]);
  assert.deepEqual(conversation, [
    { role: 'user', content: 'one\n\ntwo' },
    { role: 'assistant', content: 'answer' }
  ]);
});

test('extractPageInTab reads the article text, selection, metadata and links', () => {
  const saved = {
    document: globalThis.document,
    window: globalThis.window,
    location: globalThis.location
  };
  try {
    const anchors = [
      { href: 'https://example.com/a', innerText: 'Example A', getAttribute: () => null },
      { href: 'https://example.com/b', innerText: 'Example B', getAttribute: () => null },
      { href: 'https://example.com/a', innerText: 'Example A duplicate', getAttribute: () => null },
      { href: 'javascript:void(0)', innerText: 'script link', getAttribute: () => null }
    ];
    const article = {
      tagName: 'ARTICLE',
      innerText: 'Long sentence. '.repeat(100),
      querySelectorAll: () => anchors
    };
    globalThis.window = { getSelection: () => 'selected bit', innerHeight: 800, scrollY: 0 };
    globalThis.location = { href: 'https://example.com/article' };
    globalThis.document = {
      title: 'A test article',
      documentElement: { lang: 'en', scrollHeight: 2000, clientHeight: 800 },
      body: { innerText: 'body text', textContent: 'body text', scrollHeight: 2000 },
      querySelectorAll(selector) {
        if (selector === 'article') return [article];
        if (selector === 'a[href]') return anchors;
        return [];
      },
      querySelector(selector) {
        if (selector.includes('meta[name="description"]')) {
          return { getAttribute: () => 'A description' };
        }
        return null;
      }
    };

    const page = FreeHand.extractPageInTab({ maxChars: 600, includeLinks: true, maxLinks: 2 });
    assert.equal(page.url, 'https://example.com/article');
    assert.equal(page.title, 'A test article');
    assert.equal(page.description, 'A description');
    assert.equal(page.language, 'en');
    assert.equal(page.root, 'article');
    assert.equal(page.textLength, 'Long sentence. '.repeat(100).trim().length);
    assert.equal(page.text.length, 600);
    assert.equal(page.truncated, true);
    assert.equal(page.selection, 'selected bit');
    assert.equal(page.links.length, 2);
    assert.equal(page.links[0].text, 'Example A');
    assert.equal(page.links[0].url, 'https://example.com/a');
    assert.equal(page.linkCount, 2);
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete globalThis[key];
      else globalThis[key] = value;
    }
  }
});

test('executeBrowserTool read uses the active tab and formats the page', async () => {
  const savedChrome = globalThis.chrome;
  const calls = [];
  globalThis.chrome = {
    tabs: {
      query: async (query) => {
        assert.deepEqual(query, { active: true, currentWindow: true });
        return [{ id: 7, title: 'Tab title', url: 'https://example.com', active: true }];
      },
      get: async (id) => ({ id, title: 'Tab title', url: 'https://example.com' })
    },
    scripting: {
      executeScript: async (options) => {
        calls.push(options);
        return [{
          result: {
            url: 'https://example.com',
            title: 'Example page',
            description: 'An example',
            language: 'en',
            root: 'article',
            text: 'Hello page',
            textLength: 10,
            truncated: false,
            selection: '',
            links: [],
            linkCount: 0
          }
        }];
      }
    }
  };
  try {
    const outcome = await FreeHand.executeBrowserTool({ action: 'read', maxChars: 999999 }, {});
    assert.equal(outcome.state, 'done');
    assert.match(outcome.output, /^URL: https:\/\/example\.com/);
    assert.match(outcome.output, /Page text \(10 chars\):\n-----\nHello page/);
    assert.equal(outcome.summary, 'Example page · 10 字符');
    assert.equal(calls.length, 1);
    assert.equal(calls[0].target.tabId, 7);
    assert.deepEqual(calls[0].target.frameIds, [0]);
    assert.equal(calls[0].func, FreeHand.extractPageInTab);
    assert.equal(calls[0].args[0].maxChars, 30000);
    assert.equal(calls[0].args[0].includeLinks, false);
  } finally {
    globalThis.chrome = savedChrome;
  }
});

test('executeBrowserTool explains permission errors and rejects unknown actions', async () => {
  const savedChrome = globalThis.chrome;
  globalThis.chrome = {
    tabs: { query: async () => [{ id: 3, title: 'Chrome', url: 'chrome://extensions' }] },
    scripting: {
      executeScript: async () => {
        throw new Error('Cannot access contents of the page. Extension manifest must request permission to access the respective host.');
      }
    }
  };
  try {
    const outcome = await FreeHand.executeBrowserTool({ action: 'read' }, {});
    assert.equal(outcome.state, 'error');
    assert.match(outcome.summary, /重新点击浏览器工具栏的 WebCopilot 图标/);
    assert.match(JSON.parse(outcome.output).error, /授权所有网站/);

    const bad = await FreeHand.executeBrowserTool({ action: 'nope' }, {});
    assert.equal(bad.state, 'error');
    assert.match(JSON.parse(bad.output).error, /未知的 browser action/);
  } finally {
    globalThis.chrome = savedChrome;
  }
});

test('executeBrowserTool asks for approval before clicking', async () => {
  const savedChrome = globalThis.chrome;
  const savedSetTimeout = globalThis.setTimeout;
  let executed = 0;
  globalThis.chrome = {
    tabs: {
      query: async () => [{ id: 7, title: 'Example', url: 'https://example.com' }],
      get: async () => ({ id: 7, title: 'After', url: 'https://example.com/after', status: 'complete' })
    },
    scripting: {
      executeScript: async () => {
        executed += 1;
        return [{ result: { ok: true, clicked: { label: 'More' }, matched: 1 } }];
      }
    }
  };
  try {
    const denied = await FreeHand.executeBrowserTool(
      { action: 'click', text: 'More' },
      { approve: async (request) => { assert.equal(request.text, 'More'); return false; } }
    );
    assert.equal(denied.state, 'denied');
    assert.equal(executed, 0);

    const approved = await FreeHand.executeBrowserTool(
      { action: 'click', text: 'More' },
      { approve: async () => true }
    );
    assert.equal(approved.state, 'done');
    assert.equal(executed, 1);
    assert.match(approved.output, /Clicked "More"/);
    assert.match(approved.output, /After/);
  } finally {
    globalThis.chrome = savedChrome;
    globalThis.setTimeout = savedSetTimeout;
  }
});

test('browser tool schema exposes the cdp escape hatch', () => {
  const fn = FreeHand.BROWSER_TOOL.function;
  assert.ok(fn.parameters.properties.action.enum.includes('snapshot'));
  assert.ok(fn.parameters.properties.action.enum.includes('act'));
  assert.ok(fn.parameters.properties.action.enum.includes('cdp'));
  assert.ok(fn.description.includes('cdp'));
  assert.equal(FreeHand.BROWSER_TOOL.function.parameters.properties.op.enum.length, 7);
  assert.ok(fn.parameters.properties.ref);
  assert.ok(fn.parameters.properties.value);
  const step = fn.parameters.properties.commands.items;
  assert.ok(step.properties.method);
  assert.ok(step.properties.waitForEvent);
  assert.match(FreeHand.SYSTEM_PROMPT, /setInterceptDrags/);
  assert.match(FreeHand.SYSTEM_PROMPT, /`snapshot` returns refs/);
  assert.match(FreeHand.SYSTEM_PROMPT, /`act` uses ordinary DOM events/);
});

test('executeBrowserTool snapshot returns the DOM/ARIA control snapshot from the page script', async () => {
  const savedChrome = globalThis.chrome;
  const calls = [];
  globalThis.chrome = {
    tabs: { query: async () => [{ id: 7, title: 'Form', url: 'https://example.com/form' }] },
    scripting: {
      executeScript: async (options) => {
        calls.push(options);
        return [{
          result: {
            url: 'https://example.com/form',
            title: 'Form',
            count: 2,
            total: 5,
            generation: 1,
            text: 'URL: https://example.com/form\nTitle: Form\n[e1] textbox "Email" value=""\n[e2] button "Save"'
          }
        }];
      }
    }
  };
  try {
    const outcome = await FreeHand.executeBrowserTool({ action: 'snapshot', maxElements: 9999 }, {});
    assert.equal(outcome.state, 'done');
    assert.equal(outcome.summary, '2 个控件 / 5');
    assert.match(outcome.output, /\[e2\] button "Save"/);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].func, FreeHand.snapshotInTab);
    assert.equal(calls[0].args[0].maxElements, 300);
  } finally {
    globalThis.chrome = savedChrome;
  }
});

test('executeBrowserTool act requires approval for mutating ops and passes ref info to the confirm bar', async () => {
  const savedChrome = globalThis.chrome;
  const calls = [];
  globalThis.chrome = {
    tabs: {
      query: async () => [{ id: 7, title: 'Form', url: 'https://example.com/form' }],
      get: async () => ({ id: 7, title: 'Form', url: 'https://example.com/form' })
    },
    scripting: {
      executeScript: async (options) => {
        calls.push(options);
        if (options.func === FreeHand.refInfoInTab) {
          return [{ result: { ok: true, ref: 'e12', role: 'textbox', name: 'Email', tag: 'input' } }];
        }
        if (options.func === FreeHand.actOnRefInTab) {
          return [{
            result: {
              ok: true, ref: 'e12', op: 'fill', tag: 'input', label: 'Email',
              value: 'a@b.com', url: 'https://example.com/form', title: 'Form'
            }
          }];
        }
        throw new Error('unexpected page function');
      }
    }
  };
  try {
    let approval = null;
    const outcome = await FreeHand.executeBrowserTool(
      { action: 'act', ref: 'e12', op: 'fill', value: 'a@b.com' },
      { approve: async (request) => { approval = request; return true; } }
    );
    assert.equal(outcome.state, 'done');
    assert.equal(outcome.summary, 'fill e12');
    assert.equal(JSON.parse(outcome.output).value, 'a@b.com');
    assert.equal(approval.action, 'act');
    assert.equal(approval.op, 'fill');
    assert.equal(approval.ref, 'e12');
    assert.equal(approval.role, 'textbox');
    assert.equal(approval.name, 'Email');
    assert.equal(approval.value, 'a@b.com');
    assert.equal(calls.length, 2);
    assert.equal(calls[0].func, FreeHand.refInfoInTab);
    assert.equal(calls[1].func, FreeHand.actOnRefInTab);
    assert.deepEqual(calls[1].args[0], { ref: 'e12', op: 'fill', value: 'a@b.com' });

    calls.length = 0;
    let approved = false;
    const denied = await FreeHand.executeBrowserTool(
      { action: 'act', ref: 'e12', op: 'click' },
      { approve: async () => { approved = true; return false; } }
    );
    assert.equal(approved, true);
    assert.equal(denied.state, 'denied');
    assert.equal(calls.length, 1);
    assert.equal(calls[0].func, FreeHand.refInfoInTab);

    const invalid = await FreeHand.executeBrowserTool(
      { action: 'act', ref: 'e12', op: 'nope' },
      { approve: async () => true }
    );
    assert.equal(invalid.state, 'error');
    assert.match(invalid.output, /不支持的 act op/);
  } finally {
    globalThis.chrome = savedChrome;
  }
});

test('browser cdp sends trusted input in one approved batch, resolves event refs and detaches', async () => {
  const savedChrome = globalThis.chrome;
  const log = [];
  const listeners = new Set();
  const emit = (method, params) => {
    for (const listener of [...listeners]) listener({ tabId: 7 }, method, params);
  };
  globalThis.chrome = {
    tabs: {
      query: async () => [{ id: 7, title: 'Editor', url: 'https://example.com' }]
    },
    permissions: {
      contains: async (spec) => {
        assert.deepEqual(spec, { permissions: ['debugger'] });
        return true;
      }
    },
    debugger: {
      attach: async (target, version) => { log.push(['attach', target, version]); },
      detach: async (target) => { log.push(['detach', target]); },
      sendCommand: async (target, method, params) => {
        log.push(['send', method, params]);
        if (method === 'Input.dispatchMouseEvent' && params.type === 'mousePressed') {
          queueMicrotask(() => emit('Input.dragIntercepted', {
            data: { dragId: 'd1', items: [{ mimeType: 'text/plain', data: 'x' }] }
          }));
        }
        return { ok: true, method: method };
      },
      onEvent: {
        addListener: (listener) => { listeners.add(listener); },
        removeListener: (listener) => { listeners.delete(listener); }
      }
    }
  };
  try {
    const commands = [
      { method: 'Input.setInterceptDrags', params: { enabled: true } },
      { method: 'Input.dispatchMouseEvent', params: { type: 'mousePressed', x: 10, y: 20, button: 'left', clickCount: 1 } },
      { waitForEvent: 'Input.dragIntercepted', timeoutMs: 1000 },
      { method: 'Input.dispatchDragEvent', params: { type: 'drop', x: 100, y: 200, data: { $event: 'data' } } },
      { method: 'Input.dispatchMouseEvent', params: { type: 'mouseReleased', x: 100, y: 200, button: 'left', clickCount: 1 } }
    ];
    let approval = null;
    const outcome = await FreeHand.executeBrowserTool(
      { action: 'cdp', commands },
      { approve: async (request) => { approval = request; return true; } }
    );

    assert.equal(outcome.state, 'done');
    assert.equal(outcome.summary, '5 步 CDP');
    assert.equal(approval.action, 'cdp');
    assert.deepEqual(approval.commands, [
      'Input.setInterceptDrags',
      'Input.dispatchMouseEvent',
      'wait Input.dragIntercepted',
      'Input.dispatchDragEvent',
      'Input.dispatchMouseEvent'
    ]);

    const reported = JSON.parse(outcome.output);
    assert.equal(reported.tabId, 7);
    assert.equal(reported.results.length, 5);
    assert.equal(reported.results[2].event, 'Input.dragIntercepted');
    assert.equal(reported.results[2].params.data.dragId, 'd1');

    const drop = log.find((entry) => entry[0] === 'send' && entry[1] === 'Input.dispatchDragEvent');
    assert.deepEqual(drop[2].data, { dragId: 'd1', items: [{ mimeType: 'text/plain', data: 'x' }] });
    assert.deepEqual(log[0], ['attach', { tabId: 7 }, '1.3']);
    assert.deepEqual(log[log.length - 1], ['detach', { tabId: 7 }]);
    assert.equal(listeners.size, 0);
  } finally {
    globalThis.chrome = savedChrome;
  }
});

test('manifest requires debugger permission because Chrome does not allow it as optional', () => {
  const manifest = require('../manifest.json');
  assert.ok(manifest.permissions.includes('debugger'));
  assert.ok(!Array.isArray(manifest.optional_permissions) || !manifest.optional_permissions.includes('debugger'));
});

test('browser cdp requires debugger permission and respects the user toggle and denial', async () => {
  const savedChrome = globalThis.chrome;
  let approvals = 0;
  let attaches = 0;
  globalThis.chrome = {
    tabs: {
      query: async () => [{ id: 7, title: 'Editor', url: 'https://example.com' }]
    },
    permissions: { contains: async () => false },
    debugger: {
      attach: async () => { attaches += 1; }
    }
  };
  try {
    const missing = await FreeHand.executeBrowserTool(
      { action: 'cdp', commands: [{ method: 'Input.dispatchMouseEvent', params: { type: 'mouseMoved', x: 1, y: 2 } }] },
      { approve: async () => { approvals += 1; return true; } }
    );
    assert.equal(missing.state, 'denied');
    assert.match(missing.summary, /缺少 debugger 权限/);
    assert.match(missing.output, /debugger 权限/);
    assert.equal(approvals, 0);
    assert.equal(attaches, 0);

    globalThis.chrome.permissions.contains = async () => true;
    const disabledByToggle = await FreeHand.executeBrowserTool(
      { action: 'cdp', commands: [{ method: 'Input.dispatchMouseEvent', params: { type: 'mouseMoved', x: 1, y: 2 } }] },
      { approve: async () => { approvals += 1; return true; }, isCdpEnabled: () => false }
    );
    assert.equal(disabledByToggle.state, 'denied');
    assert.match(disabledByToggle.summary, /可信输入已关闭/);
    assert.match(disabledByToggle.output, /点击 “可信输入” 开启/);
    assert.equal(approvals, 0);
    assert.equal(attaches, 0);

    const denied = await FreeHand.executeBrowserTool(
      { action: 'cdp', commands: [{ method: 'Input.dispatchMouseEvent', params: { type: 'mouseMoved', x: 1, y: 2 } }] },
      { approve: async () => false, isCdpEnabled: () => true }
    );
    assert.equal(denied.state, 'denied');
    assert.match(denied.summary, /用户拒绝/);
    assert.equal(attaches, 0);

    const invalid = await FreeHand.executeBrowserTool({ action: 'cdp', commands: [] }, {});
    assert.equal(invalid.state, 'error');
    assert.match(invalid.output, /commands/);
  } finally {
    globalThis.chrome = savedChrome;
  }
});

test('buildSystemPrompt injects Personal Memory only when enabled; memory tool instructions are optional', () => {
  const prompt = FreeHand.buildSystemPrompt({
    personalMemoryEnabled: true,
    personalProfile: '用户希望用中文回答，先给结论。',
    nowContext: 'RECENT CONTEXT MARKER: currently open example.com',
    voicePrompt: 'VOICE STYLE MARKER: keep it short.',
    memoryTool: true
  });
  assert.match(prompt, /Tools: browser, context, memory\./);
  assert.match(prompt, /PERSONAL MEMORY/);
  assert.match(prompt, /用户希望用中文回答，先给结论/);
  assert.match(prompt, /PERSONAL MEMORY TOOL/);
  assert.match(prompt, /complete new memory/i);
  assert.match(prompt, /before your final reply/i);
  assert.match(prompt, /not a separate later task/i);
  assert.match(prompt, /RECENT CONTEXT MARKER/);
  assert.match(prompt, /VOICE STYLE MARKER/);

  const withoutTool = FreeHand.buildSystemPrompt({
    personalMemoryEnabled: true,
    personalProfile: 'only profile',
    memoryTool: false
  });
  assert.match(withoutTool, /only profile/);
  assert.ok(!withoutTool.includes('PERSONAL MEMORY TOOL'));

  assert.equal(FreeHand.buildSystemPrompt({ personalMemoryEnabled: false, personalProfile: 'ignored' }), FreeHand.SYSTEM_PROMPT);
  assert.equal(FreeHand.buildSystemPrompt(), FreeHand.SYSTEM_PROMPT);
  const voiceOnly = FreeHand.buildSystemPrompt({ personalMemoryEnabled: false, voicePrompt: 'VOICE STYLE MARKER: no memory.' });
  assert.match(voiceOnly, /VOICE STYLE MARKER: no memory\./);

  const described = FreeHand.describeToolCall('memory', { content: 'abc' });
  assert.equal(described.tool, 'memory');
  assert.equal(described.label, '更新 Personal Memory');
  assert.equal(described.detail, '3 字符');
});

test('runFreeHandAgent runs the same tool loop on the Anthropic protocol', async () => {
  const first = [
    { type: 'message_start', message: { model: 'deepseek-flash', usage: { input_tokens: 35, cache_read_input_tokens: 5, output_tokens: 1 } } },
    { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: '我先看看。' } },
    { type: 'content_block_stop', index: 0 },
    { type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id: 'toolu_1', name: 'browser', input: {} } },
    { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: '{"action":"read"}' } },
    { type: 'content_block_stop', index: 1 },
    { type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { input_tokens: 35, cache_read_input_tokens: 5, output_tokens: 10 } },
    { type: 'message_stop' }
  ];
  const final = [
    { type: 'message_start', message: { model: 'deepseek-flash', usage: { input_tokens: 50, output_tokens: 1 } } },
    { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: '答案是 42。' } },
    { type: 'content_block_stop', index: 0 },
    { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { input_tokens: 50, output_tokens: 5 } },
    { type: 'message_stop' }
  ];

  const requests = [];
  const events = [];
  let responseIndex = 0;
  const result = await FreeHand.runFreeHandAgent({
    apiKey: 'sk-test',
    apiProtocol: 'anthropic',
    model: 'deepseek-flash',
    conversation: [{ role: 'user', content: '这个页面说了什么？' }],
    webSearchEnabled: true,
    executeBrowser: async (args) => {
      events.push(['browser', args]);
      return { state: 'done', summary: '读取当前网页', output: 'URL: https://example.com\nPage text ...' };
    },
    onText: (delta, all) => events.push(['text', delta, all]),
    onSearch: () => events.push(['search']),
    fetchImpl: async (url, init) => {
      requests.push({ url, init, body: JSON.parse(init.body) });
      return new Response(anthropicSse(responseIndex++ === 0 ? first : final), { status: 200 });
    }
  });

  assert.equal(requests.length, 2);
  assert.equal(requests[0].url, FreeHand.ANTHROPIC_URL);
  assert.equal(requests[0].init.headers['x-api-key'], 'sk-test');
  assert.equal(requests[0].body.model, 'deepseek-flash');
  assert.match(requests[0].body.system, /browser/);
  assert.deepEqual(requests[0].body.tools.map((tool) => tool.name), ['browser', 'context', 'web_search']);
  assert.deepEqual(requests[0].body.messages.map((message) => message.role), ['user']);

  const second = requests[1].body.messages;
  assert.deepEqual(second.map((message) => message.role), ['user', 'assistant', 'user']);
  assert.deepEqual(second[1].content[0], { type: 'text', text: '我先看看。' });
  assert.equal(second[1].content[1].type, 'tool_use');
  assert.equal(second[1].content[1].id, 'toolu_1');
  assert.deepEqual(second[1].content[1].input, { action: 'read' });
  assert.equal(second[2].content[0].type, 'tool_result');
  assert.equal(second[2].content[0].tool_use_id, 'toolu_1');
  assert.match(second[2].content[0].content, /Page text/);
  assert.match(second[2].content[1].text, /^\[freehand\] turn 1/);

  assert.equal(result.content, '我先看看。答案是 42。');
  assert.equal(result.finalContent, '答案是 42。');
  assert.equal(result.turns, 2);
  assert.equal(result.usage.promptTokens, 90);
  assert.equal(result.usage.completionTokens, 15);
  assert.equal(result.usage.totalTokens, 105);
  assert.equal(result.usage.cachedTokens, 5);
  assert.ok(events.some((event) => event[0] === 'browser' && event[1].action === 'read'));
  assert.equal(events.filter((event) => event[0] === 'text').map((event) => event[1]).join(''), '我先看看。答案是 42。');
  assert.ok(!events.some((event) => event[0] === 'search'));
});

test('Anthropic server web_search runs inside the loop without client tool calls', async () => {
  const events = [
    { type: 'message_start', message: { model: 'deepseek-flash', usage: { input_tokens: 20, output_tokens: 1 } } },
    { type: 'content_block_start', index: 0, content_block: { type: 'server_tool_use', id: 'srvtoolu_1', name: 'web_search', input: { query: 'DeepSeek' } } },
    { type: 'content_block_stop', index: 0 },
    { type: 'content_block_start', index: 1, content_block: { type: 'web_search_tool_result', tool_use_id: 'srvtoolu_1', content: [{ type: 'web_search_result', title: 'Example', url: 'https://example.com', encrypted_content: 'e' }] } },
    { type: 'content_block_stop', index: 1 },
    { type: 'content_block_start', index: 2, content_block: { type: 'text', text: '' } },
    { type: 'content_block_delta', index: 2, delta: { type: 'text_delta', text: '根据搜索，答案是 42。' } },
    { type: 'content_block_stop', index: 2 },
    { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { input_tokens: 20, output_tokens: 8 } },
    { type: 'message_stop' }
  ];
  const requests = [];
  let searches = 0;
  const result = await FreeHand.runFreeHandAgent({
    apiKey: 'sk-test',
    apiProtocol: 'anthropic',
    conversation: [{ role: 'user', content: '搜一下' }],
    webSearchEnabled: true,
    onSearch: () => { searches += 1; },
    fetchImpl: async (url, init) => {
      requests.push({ url, body: JSON.parse(init.body) });
      return new Response(anthropicSse(events), { status: 200 });
    }
  });

  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, FreeHand.ANTHROPIC_URL);
  assert.equal(requests[0].body.tools[requests[0].body.tools.length - 1].type, 'web_search_20250305');
  assert.equal(searches, 1);
  assert.equal(result.content, '根据搜索，答案是 42。');
  assert.equal(result.turns, 1);
  assert.equal(result.usage.totalTokens, 28);
});

test('runFreeHandAgent offers the memory write tool only with Personal Memory enabled', async () => {
  const toolResponse = new Response([
    'data: ' + JSON.stringify({
      choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_mem', type: 'function', function: {
        name: 'memory',
        arguments: JSON.stringify({ content: '用户喜欢简洁的中文回答。' })
      } }] } }]
    }) + '\n\n',
    'data: {"choices":[{"delta":{},"finish_reason":"tool_calls"}]}\n\n',
    'data: [DONE]\n\n'
  ].join(''), { status: 200 });
  const answerResponse = new Response([
    'data: {"choices":[{"delta":{"content":"记住了。"}}]}\n\n',
    'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n',
    'data: [DONE]\n\n'
  ].join(''), { status: 200 });

  const requests = [];
  let index = 0;
  const memoryCalls = [];
  const result = await FreeHand.runFreeHandAgent({
    apiKey: 'sk-test',
    conversation: [{ role: 'user', content: '请记住我喜欢简洁的中文。' }],
    personalMemoryEnabled: true,
    personalProfile: '旧画像',
    nowContext: 'RECENT CONTEXT: just saw example.com',
    voicePrompt: 'VOICE STYLE MARKER: short spoken reply',
    executeMemory: async (args) => {
      memoryCalls.push(args);
      return { state: 'done', summary: '更新 Personal Memory', output: JSON.stringify({ ok: true }) };
    },
    fetchImpl: async (url, init) => {
      requests.push(JSON.parse(init.body));
      return [toolResponse, answerResponse][index++];
    }
  });

  assert.equal(result.content, '记住了。');
  assert.deepEqual(requests[0].tools.map((tool) => tool.function.name), ['browser', 'context', 'memory']);
  assert.match(requests[0].messages[0].content, /旧画像/);
  assert.match(requests[0].messages[0].content, /PERSONAL MEMORY TOOL/);
  assert.match(requests[0].messages[0].content, /just saw example\.com/);
  assert.match(requests[0].messages[0].content, /VOICE STYLE MARKER/);
  assert.deepEqual(memoryCalls, [{ content: '用户喜欢简洁的中文回答。' }]);
  const toolMessage = requests[1].messages.find((message) => message.role === 'tool');
  assert.match(toolMessage.content, /"ok":true/);

  // 没开启时，即使传了 executeMemory 也不暴露 memory 工具，也不注入画像。
  const noMemoryRequests = [];
  await FreeHand.runFreeHandAgent({
    apiKey: 'sk-test',
    conversation: [{ role: 'user', content: '不用记忆' }],
    personalMemoryEnabled: false,
    personalProfile: 'should not appear',
    nowContext: 'neither should this now context',
    voicePrompt: 'VOICE STYLE MARKER: present without memory',
    executeMemory: async () => ({ state: 'done', output: '{}' }),
    fetchImpl: async (url, init) => {
      noMemoryRequests.push(JSON.parse(init.body));
      return new Response([
        'data: {"choices":[{"delta":{"content":"好"}}]}\n\n',
        'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n',
        'data: [DONE]\n\n'
      ].join(''), { status: 200 });
    }
  });
  assert.deepEqual(noMemoryRequests[0].tools.map((tool) => tool.function.name), ['browser', 'context']);
  assert.ok(!noMemoryRequests[0].messages[0].content.includes('should not appear'));
  assert.ok(!noMemoryRequests[0].messages[0].content.includes('neither should this now context'));
  assert.match(noMemoryRequests[0].messages[0].content, /VOICE STYLE MARKER: present without memory/);
});

test('browser cdp aborts a sendCommand that never settles, reports an error and detaches', async () => {
  const savedChrome = globalThis.chrome;
  const log = [];
  globalThis.chrome = {
    tabs: {
      query: async () => [{ id: 7, title: 'Editor', url: 'https://example.com' }]
    },
    permissions: { contains: async () => true },
    debugger: {
      attach: async () => { log.push('attach'); },
      detach: async () => { log.push('detach'); },
      // Runtime.evaluate 的 awaitPromise 等了一个永不 settle 的 Promise 时，
      // Chrome 的 sendCommand 也永远不返回。
      sendCommand: () => new Promise(() => {}),
      onEvent: { addListener: () => {}, removeListener: () => {} }
    }
  };
  try {
    const outcome = await FreeHand.executeBrowserTool(
      { action: 'cdp', commands: [{ method: 'Runtime.evaluate', params: { expression: 'new Promise(() => {})', awaitPromise: true } }] },
      { approve: async () => true, isCdpEnabled: () => true, cdpCommandTimeoutMs: 30 }
    );
    assert.equal(outcome.state, 'error');
    assert.match(outcome.output, /等待超过 30ms/);
    assert.match(outcome.output, /Runtime\.evaluate/);
    assert.equal(log[0], 'attach');
    assert.equal(log[log.length - 1], 'detach');
  } finally {
    globalThis.chrome = savedChrome;
  }
});
