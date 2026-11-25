import fp from 'fastify-plugin';

export interface RoutingAdapter {
  directions(
    origin: { lat: number; lng: number },
    destination: { lat: number; lng: number },
  ): Promise<{
    distanceM: number;
    durationS: number;
    source: 'road' | 'estimated';
    geometry: string | null;
  }>;
}

declare module 'fastify' {
  interface FastifyInstance {
    routingAdapter: RoutingAdapter;
  }
}

export const routingPlugin = fp(async (app) => {
  // Stub — returns estimated straight-line × detour factor until routing service is configured
  const routingAdapter: RoutingAdapter = {
    async directions(origin, destination) {
      const R = 6_371_000; // Earth radius in meters
      const dLat = ((destination.lat - origin.lat) * Math.PI) / 180;
      const dLng = ((destination.lng - origin.lng) * Math.PI) / 180;
      const a =
        Math.sin(dLat / 2) ** 2 +
        Math.cos((origin.lat * Math.PI) / 180) *
          Math.cos((destination.lat * Math.PI) / 180) *
          Math.sin(dLng / 2) ** 2;
      const straightLineM = R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
      const detourM = straightLineM * 1.4;
      return {
        distanceM: detourM,
        durationS: detourM / 8.33, // ~30 km/h
        source: 'estimated',
        geometry: null,
      };
    },
  };
  app.decorate('routingAdapter', routingAdapter);
});
