import type { Coordinates } from '@travelbuddy/contracts';
import type { RoutingAdapter } from '../../plugins/routing.js';
import {
  DEFAULT_ROUTING_TIMEOUT_MS,
  routeWithFallback,
  type RouteResult,
} from '../../shared/routing-adapter.js';

export class RoutesApiService {
  constructor(
    private readonly routingAdapter: RoutingAdapter,
    private readonly timeoutMs = DEFAULT_ROUTING_TIMEOUT_MS,
  ) {}

  /**
   * Computes point-to-point directions via `routingAdapter` with a 2s timeout
   * and straight-line × 1.4 detour fallback (FR-037, FR-051, FR-055, NFR-014).
   * Coordinates are never logged (BR-019, §2.9).
   */
  async getDirections(origin: Coordinates, destination: Coordinates): Promise<RouteResult> {
    return routeWithFallback(this.routingAdapter, origin, destination, this.timeoutMs);
  }
}
