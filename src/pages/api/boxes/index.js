import { addBox, json, readJson } from '../../../lib/boxes.js';

export const prerender = false;

export async function POST({ request, clientAddress }) {
  const result = await addBox(await readJson(request), clientAddress);
  const status = { invalid: 400, duplicate: 409, name: 422, limit: 429 }[result.error] ?? 201;
  return json(status, result);
}
