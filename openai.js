export const DEFAULT_OPENAI_MODEL = 'gpt-6.1-terra';

export async function generateOpenAI({system, prompt, context='', images=[], model=process.env.OPENAI_MODEL || DEFAULT_OPENAI_MODEL, maxTokens=8192, onUsage, fetchImpl=fetch}) {
  if (!process.env.OPENAI_API_KEY) throw new Error('OpenAI is not configured on the server.');
  const started = Date.now();
  const response = await fetchImpl('https://api.openai.com/v1/responses', {
    method: 'POST', signal: AbortSignal.timeout(90000),
    headers: {Authorization: `Bearer ${process.env.OPENAI_API_KEY}`, 'Content-Type': 'application/json'},
    body: JSON.stringify({
      model, store: false, max_output_tokens: maxTokens, reasoning: {effort: 'low'},
      instructions: system + '\nCall act exactly once with the complete plan. Keep builds compact and use geometric build ops instead of hundreds of individual blocks.',
      input: [{role: 'user', content: [{type: 'input_text', text: context + '\n\n' + prompt}, ...images.map(data => ({type: 'input_image', image_url: `data:image/jpeg;base64,${data}`}))]}],
      tools: [{type: 'function', name: 'act', description: 'Return a voxel world build plan or a review.', strict: false,
        parameters: {type: 'object', properties: {message: {type: 'string'}, actions: {type: 'array', items: {type: 'object'}}, note: {type: 'string'}, ok: {type: 'boolean'}}, required: ['message', 'actions']}}],
      tool_choice: {type: 'function', name: 'act'}, parallel_tool_calls: false,
    }),
  });
  if (!response.ok) {
    const detail = await response.json().catch(() => ({}));
    const message = response.status === 401 ? 'OpenAI rejected the server API key.'
      : detail.error?.code === 'insufficient_quota' ? 'OpenAI credits or project quota are exhausted.'
      : response.status === 429 ? 'OpenAI is rate limited. Try again shortly.'
      : `OpenAI request failed (HTTP ${response.status}).`;
    const error = new Error(message); error.status = response.status; throw error;
  }
  const data = await response.json();
  onUsage?.(data.usage || {}, data.model || model);
  const calls = data.output?.filter(item => item.type === 'function_call' && item.name === 'act') || [];
  let plan;
  try { plan = JSON.parse(calls[0]?.arguments); } catch {}
  if (data.status !== 'completed' || calls.length !== 1 || !Array.isArray(plan?.actions) || plan.actions.length > 500 || plan.actions.some(action => !action || typeof action.do !== 'string')) {
    throw new Error('OpenAI returned an incomplete build plan. Try a smaller build.');
  }
  return {message: String(plan.message || ''), actions: plan.actions, note: String(plan.note || ''), ...(plan.ok === true ? {ok: true} : {}), usage: data.usage,
    inference: {provider: 'openai', network: null, subnet: null, model: data.model || model, requestId: data.id || null, latencyMs: Date.now() - started, verifiedResponse: true}};
}
