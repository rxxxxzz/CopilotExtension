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
