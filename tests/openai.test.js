import test from 'node:test';
import assert from 'node:assert/strict';
import {generateOpenAI} from '../openai.js';
import handler from '../api/ai.js';
import status from '../api/status.js';

const completed = (plan) => ({status: 'completed', id: 'response-test', model: 'test-model', usage: {input_tokens: 100, output_tokens: 20}, output: [{type: 'function_call', name: 'act', arguments: JSON.stringify(plan)}]});
process.env.OPENAI_API_KEY = 'test-only';

test('OpenAI sends world context and images, and returns accurate provenance', async () => {
  let usage;
  const result = await generateOpenAI({system: 'world rules', prompt: 'tower', context: 'ground y=40', images: ['jpeg'], onUsage: u => usage = u,
    fetchImpl: async (url, options) => {
      assert.equal(url, 'https://api.openai.com/v1/responses');
      const body = JSON.parse(options.body);
      assert.equal(body.store, false);
      assert.match(body.input[0].content[0].text, /ground y=40/);
      assert.equal(body.input[0].content[1].image_url, 'data:image/jpeg;base64,jpeg');
      assert.equal(body.tool_choice.name, 'act');
      return {ok: true, json: async () => completed({message: 'Done', actions: [{do: 'build', ops: []}]})};
    }});
  assert.equal(result.inference.provider, 'openai');
  assert.equal(result.inference.network, null);
  assert.equal(result.inference.subnet, null);
  assert.equal(result.inference.verifiedResponse, true);
  assert.equal(usage.input_tokens, 100);
});

test('incomplete, malformed, and oversized OpenAI plans are rejected', async () => {
  for (const data of [
    {...completed({actions: []}), status: 'incomplete'},
    completed({actions: [null]}),
    completed({actions: Array(501).fill({do: 'say'})}),
    {status: 'completed', output: [{type: 'function_call', name: 'act', arguments: '{bad'}]},
  ]) await assert.rejects(generateOpenAI({system: 's', prompt: 'p', fetchImpl: async () => ({ok: true, json: async () => data})}), /incomplete build plan/);
});

test('OpenAI errors do not expose upstream messages or credentials', async () => {
  await assert.rejects(generateOpenAI({system: 's', prompt: 'p', fetchImpl: async () => ({ok: false, status: 429, json: async () => ({error: {code: 'insufficient_quota', message: 'private upstream text'}})})}), error => error.status === 429 && error.message === 'OpenAI credits or project quota are exhausted.');
});

test('hosted generation and status both select OpenAI', async () => {
  process.env.PROVIDER = 'openai'; process.env.HOSTED_LIVE_AI = '1'; delete process.env.HOSTED_REQUIRE_PASSWORD;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ok: true, json: async () => completed({message: 'Done', actions: [{do: 'say', text: 'Ready'}]})});
  try {
    const res = {status(code) {this.code = code; return this;}, json(body) {this.body = body; return this;}};
    await handler({method: 'POST', body: {prompt: 'Hello'}}, res);
    assert.equal(res.code, 200); assert.equal(res.body.provider, 'openai'); assert.equal(res.body.mock, false);
    status({}, res);
    assert.equal(res.body.provider, 'openai'); assert.equal(res.body.model, 'gpt-6.1-terra'); assert.equal(res.body.requiresPassword, false);
  } finally {globalThis.fetch = originalFetch;}
});
