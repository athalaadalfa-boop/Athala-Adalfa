import * as THREE from 'three';
import {
  InteractableMeta,
  InteractionEventBus,
} from './interactionBus';

export const INTERACTABLE_LAYER = 1;

export interface SceneInteractable {
  meta: InteractableMeta;
  /** Lightweight mesh or group checked by the raycaster */
  hitObject: THREE.Object3D;
  /** Optional dynamic verb/label override (e.g., "Dim" vs "Brighten") */
  getPromptMeta?: () => InteractableMeta;
  /** Visual highlight callback invoked only when focus enters/leaves */
  onFocusChange?: (focused: boolean) => void;
  /** Triggered when player presses E while looking at this object; returns short feedback string */
  onInteract: () => string;
}

/**
 * Decoupled, zero-GC raycasting interaction system.
 * Operates solely on the camera and registered interactable proxies —
 * completely independent of PlayerController movement/physics.
 */
export class InteractionSystem {
  public readonly bus: InteractionEventBus;
  private readonly camera: THREE.Camera;
  private readonly hitObjects: THREE.Object3D[] = [];
  private readonly objectToInteractable = new Map<THREE.Object3D, SceneInteractable>();

  // Pre-allocated zero-GC raycast structures
  private readonly _raycaster = new THREE.Raycaster();
  private readonly _centerNdc = new THREE.Vector2(0, 0);
  private readonly _intersections: THREE.Intersection[] = [];

  private enabled = false;
  private focused: SceneInteractable | null = null;
  private focusedMetaSnapshot: InteractableMeta | null = null;
  private maxRayDistance = 0;

  constructor(
    camera: THREE.Camera,
    interactables: readonly SceneInteractable[],
    bus = new InteractionEventBus(),
  ) {
    this.camera = camera;
    this.bus = bus;

    this._raycaster.layers.set(INTERACTABLE_LAYER);
    this._raycaster.near = 0.15;

    for (let i = 0; i < interactables.length; i++) {
      this.register(interactables[i]);
    }

    window.addEventListener('keydown', this.onKeyDown);
  }

  public register(item: SceneInteractable): void {
    item.hitObject.layers.enable(INTERACTABLE_LAYER);
    this.hitObjects.push(item.hitObject);
    this.objectToInteractable.set(item.hitObject, item);
    if (item.meta.maxDistance > this.maxRayDistance) {
      this.maxRayDistance = item.meta.maxDistance;
      this._raycaster.far = this.maxRayDistance;
    }
  }

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled && this.focused) {
      this.setFocused(null);
    }
  }

  public getFocusedMeta(): InteractableMeta | null {
    return this.focusedMetaSnapshot;
  }

  /**
   * Zero-GC per-frame raycast from exact screen center (0, 0) against
   * the dedicated interactable hit proxies only.
   */
  public update(): void {
    if (!this.enabled || this.hitObjects.length === 0) {
      if (this.focused) this.setFocused(null);
      return;
    }

    this._intersections.length = 0;
    this._raycaster.setFromCamera(this._centerNdc, this.camera);
    this._raycaster.intersectObjects(this.hitObjects, false, this._intersections);

    let nextHit: SceneInteractable | null = null;
    for (let i = 0; i < this._intersections.length; i++) {
      const hit = this._intersections[i];
      const item = this.objectToInteractable.get(hit.object);
      if (!item) continue;
      if (hit.distance <= item.meta.maxDistance) {
        nextHit = item;
        break; // intersectObjects returns hits sorted closest-first
      }
    }

    if (nextHit !== this.focused) {
      this.setFocused(nextHit);
    }
  }

  public triggerFocused(): boolean {
    if (!this.enabled || !this.focused) return false;

    const targetItem = this.focused;
    const feedbackText = targetItem.onInteract();
    const updatedMeta = targetItem.getPromptMeta ? targetItem.getPromptMeta() : targetItem.meta;

    // Emit interact event first
    this.bus.emit('interact', {
      target: updatedMeta,
      feedbackText,
      timestamp: performance.now(),
    });

    // Refresh prompt text immediately if action verb toggled (e.g., Dim <-> Brighten)
    if (
      this.focusedMetaSnapshot &&
      (this.focusedMetaSnapshot.actionVerb !== updatedMeta.actionVerb ||
        this.focusedMetaSnapshot.label !== updatedMeta.label)
    ) {
      const prev = this.focusedMetaSnapshot;
      this.focusedMetaSnapshot = { ...updatedMeta };
      this.bus.emit('focus-change', {
        previous: prev,
        current: this.focusedMetaSnapshot,
      });
    }

    return true;
  }

  private setFocused(next: SceneInteractable | null): void {
    const prevItem = this.focused;
    const prevMeta = this.focusedMetaSnapshot;

    if (prevItem) {
      prevItem.onFocusChange?.(false);
    }

    this.focused = next;
    if (next) {
      next.onFocusChange?.(true);
      const rawMeta = next.getPromptMeta ? next.getPromptMeta() : next.meta;
      this.focusedMetaSnapshot = { ...rawMeta };
    } else {
      this.focusedMetaSnapshot = null;
    }

    this.bus.emit('focus-change', {
      previous: prevMeta,
      current: this.focusedMetaSnapshot,
    });
  }

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    if (!this.enabled || e.repeat) return;
    if (e.code === 'KeyE') {
      if (this.triggerFocused()) {
        e.preventDefault();
      }
    }
  };

  public dispose(): void {
    window.removeEventListener('keydown', this.onKeyDown);
    if (this.focused) {
      this.focused.onFocusChange?.(false);
      this.focused = null;
      this.focusedMetaSnapshot = null;
    }
    this.bus.clear();
    this.hitObjects.length = 0;
    this.objectToInteractable.clear();
  }
}
