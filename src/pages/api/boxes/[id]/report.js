import { boxId, json, readJson, reportBox } from '../../../../lib/boxes.js';

export const prerender = false;

export async function POST({ params, request, clientAddress }) {
  const id = boxId(params.id);
  if (!id || !await readJson(request)) return json(400, { error: 'invalid' });
  await reportBox(id, clientAddress);
  return json(204);
}
