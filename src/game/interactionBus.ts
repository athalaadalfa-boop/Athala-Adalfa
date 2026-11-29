export type InteractableCategory = 'switch' | 'bell' | 'target' | 'vane' | 'prop';

export interface InteractableMeta {
  id: string;
  label: string;
  actionVerb: string;
  maxDistance: number;
  category: InteractableCategory;
}

export interface InteractionCandidate {
  id: string;
  distance: number;
  maxDistance: number;
}

export interface FocusChangeEvent {
  previous: InteractableMeta | null;
  current: InteractableMeta | null;
}

export interface InteractTriggeredEvent {
  target: InteractableMeta;
  feedbackText: string;
  timestamp: number;
}

export interface InteractionEventMap {
  'focus-change': FocusChangeEvent;
  interact: InteractTriggeredEvent;
}

type Listener<T> = (payload: T) => void;

/**
 * Lightweight, strongly-typed event bus decoupling raycast interaction detection
 * from gameplay mechanics, scene props, audio, and React HUD state.
 */
export class InteractionEventBus {
  private readonly listeners: {
    [K in keyof InteractionEventMap]: Set<Listener<InteractionEventMap[K]>>;
  } = {
    'focus-change': new Set(),
    interact: new Set(),
  };

  public on<K extends keyof InteractionEventMap>(
    event: K,
    listener: Listener<InteractionEventMap[K]>,
  ): () => void {
    this.listeners[event].add(listener);
    return () => {
      this.listeners[event].delete(listener);
    };
  }

  public emit<K extends keyof InteractionEventMap>(
    event: K,
    payload: InteractionEventMap[K],
  ): void {
    for (const listener of this.listeners[event]) {
      listener(payload);
    }
  }

  public clear(): void {
    this.listeners['focus-change'].clear();
    this.listeners.interact.clear();
  }
}

/**
 * Pure helper selecting the nearest interactable candidate within its valid reach.
 * Returns null if all candidates exceed their maxDistance.
 */
export function selectClosestInteractable(
  candidates: readonly InteractionCandidate[],
): InteractionCandidate | null {
  let best: InteractionCandidate | null = null;
  for (let i = 0; i < candidates.length; i++) {
    const c = candidates[i];
    if (c.distance < 0 || c.distance > c.maxDistance) continue;
    if (!best || c.distance < best.distance) {
      best = c;
    }
  }
  return best;
}
