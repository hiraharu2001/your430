import { boxId, json, readJson, removeBox } from '../../../lib/boxes.js';

export const prerender = false;

export async function DELETE({ params, request }) {
  const id = boxId(params.id);
  const body = await readJson(request);
  if (!id || !body) return json(400, { error: 'invalid' });
  return json(await removeBox(id, body.token) ? 204 : 404);
}
