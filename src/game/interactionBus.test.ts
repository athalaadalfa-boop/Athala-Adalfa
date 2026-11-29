import test from 'node:test';
import assert from 'node:assert/strict';
import {
  InteractableMeta,
  InteractionEventBus,
  selectClosestInteractable,
} from './interactionBus';

test('selectClosestInteractable filters out-of-range targets and picks nearest valid hit', () => {
  const result = selectClosestInteractable([
    { id: 'far-bell', distance: 8.5, maxDistance: 4.5 },
    { id: 'mid-target', distance: 5.2, maxDistance: 6.0 },
    { id: 'near-switch', distance: 2.1, maxDistance: 4.0 },
  ]);

  assert.ok(result !== null);
  assert.equal(result.id, 'near-switch');
});

test('selectClosestInteractable returns null when all hits exceed maxDistance', () => {
  const result = selectClosestInteractable([
    { id: 'switch-a', distance: 4.6, maxDistance: 4.5 },
    { id: 'target-b', distance: 12.0, maxDistance: 6.5 },
  ]);

  assert.equal(result, null);
});

test('InteractionEventBus emits focus-change and interact events and supports unsubscribing', () => {
  const bus = new InteractionEventBus();
  const focusEvents: Array<string | null> = [];
  const interactEvents: string[] = [];

  const meta: InteractableMeta = {
    id: 'deck-bell',
    label: 'Range Bell',
    actionVerb: 'Ring',
    maxDistance: 4.5,
    category: 'bell',
  };

  const unsubFocus = bus.on('focus-change', (ev) => {
    focusEvents.push(ev.current ? ev.current.id : null);
  });
  const unsubInteract = bus.on('interact', (ev) => {
    interactEvents.push(`${ev.target.id}:${ev.feedbackText}`);
  });

  bus.emit('focus-change', { previous: null, current: meta });
  bus.emit('interact', {
    target: meta,
    feedbackText: 'Range Bell Rung',
    timestamp: 1000,
  });
  bus.emit('focus-change', { previous: meta, current: null });

  unsubFocus();
  unsubInteract();

  // Subsequent emits must not reach unsubscribed listeners
  bus.emit('focus-change', { previous: null, current: meta });
  bus.emit('interact', {
    target: meta,
    feedbackText: 'Ignored',
    timestamp: 2000,
  });

  assert.deepEqual(focusEvents, ['deck-bell', null]);
  assert.deepEqual(interactEvents, ['deck-bell:Range Bell Rung']);
});
