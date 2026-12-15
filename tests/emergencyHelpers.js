import { WorkerProfile } from '../src/models/index.js';
import { processDispatch } from '../src/modules/emergency/emergency.dispatch.js';
import { createMemoryScheduler } from '../src/queues/scheduler.js';
import { makeApp } from './authHelpers.js';
import { API, makeCategory, readyWorker } from './marketplaceHelpers.js';

// The customer in tests (customerWithAddress) is at this position.
export const CUSTOMER = { longitude: 67.05, latitude: 24.82 };
const KM_PER_DEGREE = 111.195;
export const northOf = (km) => ({
  longitude: CUSTOMER.longitude,
  latitude: CUSTOMER.latitude + km / KM_PER_DEGREE,
});

export function makeEmergencyApp(options = {}) {
  const scheduler = createMemoryScheduler();
  const app = makeApp({ emergencyScheduler: scheduler, ...options });
  return { app, scheduler };
}

export const emergencyCategory = (name) => makeCategory(name, { supportsEmergency: true });

// A worker who can take emergencies, standing `km` kilometres north of the customer.
export async function emergencyWorker(app, category, opts = {}) {
  const {
    km = 1,
    level = 'registered',
    rating = 0,
    areas = [],
    fullName = 'Emergency Worker',
    radiusKm = 15,
    acceptsEmergency = true,
    availability = 'available',
    located = true,
    categories,
  } = opts;
  const worker = await readyWorker(app, categories ?? [category], { fullName, areas });
  if (acceptsEmergency)
    await worker.agent.patch(`${API}/workers/me`).send({ acceptsEmergency: true });
  if (located) await worker.agent.patch(`${API}/workers/me/location`).send(northOf(km));
  await worker.agent.patch(`${API}/workers/me/availability`).send({ availability });
  await WorkerProfile.updateOne(
    { user: worker.user.id },
    { $set: { verificationLevel: level, ratingAverage: rating, serviceRadiusKm: radiusKm } },
  );
  return worker;
}

export const requestEmergency = (customer, category, over = {}, headers = {}) => {
  let req = customer.agent.post(`${API}/emergency`);
  for (const [k, v] of Object.entries(headers)) req = req.set(k, v);
  return req.send({
    categoryId: String(category._id),
    addressId: customer.addressId,
    description: 'Gas leak smell in the kitchen, need help now',
    ...over,
  });
};

// Runs every queued "dispatch" job once (jobs they add are left for the next call), like the worker would.
export async function runDispatchJobs(scheduler) {
  const results = [];
  for (const job of scheduler.take('dispatch'))
    results.push(await processDispatch(job.data, { scheduler }));
  return results;
}

export const jobsOf = (scheduler, name) => scheduler.jobs.filter((j) => j.name === name);
