import { randomUUID } from 'node:crypto';
import type { LiveTrip, WsServerMessage } from '@travelbuddy/contracts';
import type { Redis } from 'ioredis';

export interface ActiveTripSocket {
  send(message: WsServerMessage): void;
  closeWithReason(reason: 'trip_ended' | 'superseded' | 'idle_timeout', closeCode: number): void;
  cleanup(): void;
}

type TripPubSubEvent =
  | { originInstanceId: string; kind: 'trip.state'; trip: LiveTrip }
  | { originInstanceId: string; kind: 'trip.ended'; trip: LiveTrip };

export function tripEventsChannel(tripId: string): string {
  return `trip:events:${tripId}`;
}

/**
 * Coordinates active WebSocket sessions in-process and propagates non-coordinate
 * trip state updates across instances via Redis Pub/Sub `trip:events:{tripId}` (API §5.2).
 */
export class TripEventsHub {
  private readonly instanceId = randomUUID();
  private readonly activeSockets = new Map<string, ActiveTripSocket>();
  private readonly subscribedTrips = new Set<string>();
  private subscriber: Redis | null = null;
  private subscriberReady: Promise<void> | null = null;
  private closed = false;

  constructor(private readonly redis: Redis) {}

  private async ensureSubscriber(): Promise<Redis | null> {
    if (this.closed) return null;
    if (this.subscriber) {
      if (this.subscriberReady) await this.subscriberReady;
      return this.subscriber;
    }

    const sub = this.redis.duplicate({
      lazyConnect: true,
      maxRetriesPerRequest: 1,
    });
    sub.on('error', () => {
      // Prevent unhandled error crashes when Redis is closing or unavailable
    });
    sub.on('message', (channel, raw) => {
      if (!channel.startsWith('trip:events:')) return;
      const tripId = channel.slice('trip:events:'.length);
      let parsed: TripPubSubEvent | null = null;
      try {
        parsed = JSON.parse(raw) as TripPubSubEvent;
      } catch {
        return;
      }
      if (!parsed || parsed.originInstanceId === this.instanceId) {
        return;
      }

      const socket = this.activeSockets.get(tripId);
      if (!socket) return;

      if (parsed.kind === 'trip.state') {
        socket.send({ type: 'trip.state', payload: parsed.trip });
      } else if (parsed.kind === 'trip.ended') {
        socket.send({ type: 'trip.state', payload: parsed.trip });
        socket.closeWithReason('trip_ended', 1000);
        this.activeSockets.delete(tripId);
      }
    });

    this.subscriber = sub;
    this.subscriberReady = sub.connect().catch(() => {});
    await this.subscriberReady;
    return this.subscriber;
  }

  /**
   * Registers the sole active WebSocket for `tripId`. If an older socket exists,
   * sends `session.closed { reason: 'superseded' }` and closes it with `4409` (API §5.1).
   */
  async registerSocket(tripId: string, entry: ActiveTripSocket): Promise<void> {
    const existing = this.activeSockets.get(tripId);
    if (existing && existing !== entry) {
      this.activeSockets.delete(tripId);
      existing.closeWithReason('superseded', 4409);
    }

    this.activeSockets.set(tripId, entry);

    if (!this.subscribedTrips.has(tripId)) {
      this.subscribedTrips.add(tripId);
      try {
        const sub = await this.ensureSubscriber();
        if (sub && !this.closed && this.activeSockets.get(tripId) === entry) {
          await sub.subscribe(tripEventsChannel(tripId));
        }
      } catch {
        // Non-fatal in single-instance / disconnected test scenarios
      }
    }
  }

  async unregisterSocket(tripId: string, entry: ActiveTripSocket): Promise<void> {
    if (this.activeSockets.get(tripId) !== entry) {
      return;
    }
    this.activeSockets.delete(tripId);
    if (this.subscribedTrips.delete(tripId) && this.subscriber && !this.closed) {
      await this.subscriber.unsubscribe(tripEventsChannel(tripId)).catch(() => {});
    }
  }

  /**
   * Delivers `trip.state` to the local socket (if any) and publishes to Redis Pub/Sub.
   * Never publishes coordinates (BR-019, API §5.2).
   */
  async publishTripState(trip: LiveTrip): Promise<void> {
    const local = this.activeSockets.get(trip.id);
    if (local) {
      local.send({ type: 'trip.state', payload: trip });
    }

    const event: TripPubSubEvent = {
      originInstanceId: this.instanceId,
      kind: 'trip.state',
      trip,
    };
    await this.redis
      .publish(tripEventsChannel(trip.id), JSON.stringify(event))
      .catch(() => {});
  }

  /**
   * Notifies active WebSocket(s) that the trip ended, closes with `1000`, and publishes to Redis Pub/Sub.
   */
  async publishTripEnded(trip: LiveTrip): Promise<void> {
    const local = this.activeSockets.get(trip.id);
    if (local) {
      this.activeSockets.delete(trip.id);
      local.send({ type: 'trip.state', payload: trip });
      local.closeWithReason('trip_ended', 1000);
    }

    const event: TripPubSubEvent = {
      originInstanceId: this.instanceId,
      kind: 'trip.ended',
      trip,
    };
    await this.redis
      .publish(tripEventsChannel(trip.id), JSON.stringify(event))
      .catch(() => {});
  }

  async close(): Promise<void> {
    this.closed = true;
    for (const entry of this.activeSockets.values()) {
      entry.cleanup();
    }
    this.activeSockets.clear();
    this.subscribedTrips.clear();

    if (this.subscriber) {
      try {
        this.subscriber.disconnect();
      } catch {
        // ignore
      }
      this.subscriber = null;
    }
  }
}
