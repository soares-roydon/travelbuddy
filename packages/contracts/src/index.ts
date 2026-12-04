import { Type, type Static, type TSchema } from '@sinclair/typebox';

// ============================================================================
// Primitives & Helpers
// ============================================================================

export const UUIDSchema = Type.String({ format: 'uuid' });
export const ISODateSchema = Type.String({ pattern: '^\\d{4}-\\d{2}-\\d{2}$' });
export const ISODateTimeSchema = Type.String({ format: 'date-time' });

export const UsernameSchema = Type.String({
  minLength: 3,
  maxLength: 30,
  pattern: '^[a-z0-9_]+$',
  description: 'Lowercase alphanumeric and underscores, 3-30 chars',
});

export const CoordinatesSchema = Type.Object(
  {
    lat: Type.Number({ minimum: -90, maximum: 90 }),
    lng: Type.Number({ minimum: -180, maximum: 180 }),
  },
  { additionalProperties: false }
);
export type Coordinates = Static<typeof CoordinatesSchema>;

export const PageSchema = <T extends TSchema>(item: T) =>
  Type.Object(
    {
      items: Type.Array(item),
      nextCursor: Type.Union([Type.String(), Type.Null()]),
    },
    { additionalProperties: false }
  );

export const PaginationQuerySchema = Type.Object(
  {
    limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 50, default: 20 })),
    cursor: Type.Optional(Type.String({ minLength: 1 })),
  },
  { additionalProperties: false }
);

// ============================================================================
// RFC 9457 Problem Details
// ============================================================================

export const ErrorCodeSchema = Type.Union([
  Type.Literal('validation_failed'),
  Type.Literal('invalid_bbox'),
  Type.Literal('unauthorized'),
  Type.Literal('token_expired'),
  Type.Literal('invalid_credentials'),
  Type.Literal('invalid_google_token'),
  Type.Literal('invalid_refresh_token'),
  Type.Literal('token_reuse_detected'),
  Type.Literal('forbidden'),
  Type.Literal('not_found'),
  Type.Literal('email_taken'),
  Type.Literal('username_taken'),
  Type.Literal('no_password_set'),
  Type.Literal('review_exists'),
  Type.Literal('already_reported'),
  Type.Literal('itinerary_limit_reached'),
  Type.Literal('itinerary_in_active_trip'),
  Type.Literal('trip_already_active'),
  Type.Literal('trip_not_active'),
  Type.Literal('trip_still_active'),
  Type.Literal('invalid_transition'),
  Type.Literal('version_conflict'),
  Type.Literal('upload_not_found_in_storage'),
  Type.Literal('invalid_state'),
  Type.Literal('payload_too_large'),
  Type.Literal('unsupported_media_type'),
  Type.Literal('outside_service_area'),
  Type.Literal('invalid_pick'),
  Type.Literal('invalid_place'),
  Type.Literal('invalid_day'),
  Type.Literal('invalid_upload'),
  Type.Literal('photo_limit_exceeded'),
  Type.Literal('no_candidates'),
  Type.Literal('precondition_required'),
  Type.Literal('rate_limited'),
  Type.Literal('internal_error'),
  Type.Literal('service_unavailable'),
]);
export type ErrorCode = Static<typeof ErrorCodeSchema>;

export const ProblemDetailsSchema = Type.Object(
  {
    type: Type.String({ format: 'uri' }),
    title: Type.String(),
    status: Type.Integer(),
    code: ErrorCodeSchema,
    detail: Type.String(),
    requestId: Type.String(),
    errors: Type.Optional(
      Type.Array(
        Type.Object(
          { path: Type.String(), message: Type.String() },
          { additionalProperties: false }
        )
      )
    ),
  },
  { additionalProperties: true }
);
export type ProblemDetails = Static<typeof ProblemDetailsSchema>;

// ============================================================================
// Identity (FR-001 to FR-007, FR-104, FR-105)
// ============================================================================

export const AuthProviderSchema = Type.Union([
  Type.Literal('password'),
  Type.Literal('google'),
]);

export const UserSchema = Type.Object(
  {
    id: UUIDSchema,
    email: Type.String({ format: 'email' }),
    username: UsernameSchema,
    displayName: Type.String({ minLength: 1, maxLength: 50 }),
    avatarUrl: Type.Union([Type.String({ format: 'uri' }), Type.Null()]),
    providers: Type.Array(AuthProviderSchema),
    createdAt: ISODateTimeSchema,
  },
  { additionalProperties: false }
);
export type User = Static<typeof UserSchema>;

export const AuthResultSchema = Type.Object(
  {
    user: UserSchema,
    accessToken: Type.String(),
    expiresInS: Type.Integer(),
  },
  { additionalProperties: false }
);
export type AuthResult = Static<typeof AuthResultSchema>;

export const RegisterBodySchema = Type.Object(
  {
    email: Type.String({ format: 'email', maxLength: 254 }),
    password: Type.String({ minLength: 10, maxLength: 128 }),
    username: UsernameSchema,
    displayName: Type.String({ minLength: 1, maxLength: 50 }),
  },
  { additionalProperties: false }
);
export type RegisterBody = Static<typeof RegisterBodySchema>;

export const LoginBodySchema = Type.Object(
  {
    email: Type.String({ format: 'email', maxLength: 254 }),
    password: Type.String({ minLength: 1, maxLength: 128 }),
  },
  { additionalProperties: false }
);
export type LoginBody = Static<typeof LoginBodySchema>;

export const GoogleAuthBodySchema = Type.Object(
  { idToken: Type.String({ minLength: 1 }) },
  { additionalProperties: false }
);

export const RefreshResultSchema = Type.Object(
  { accessToken: Type.String(), expiresInS: Type.Integer() },
  { additionalProperties: false }
);

export const UpdateMeBodySchema = Type.Object(
  {
    displayName: Type.Optional(Type.String({ minLength: 1, maxLength: 50 })),
    username: Type.Optional(UsernameSchema),
    avatarUploadId: Type.Optional(Type.Union([UUIDSchema, Type.Null()])),
  },
  { additionalProperties: false }
);
export type UpdateMeBody = Static<typeof UpdateMeBodySchema>;

export const ChangePasswordBodySchema = Type.Object(
  {
    currentPassword: Type.String({ minLength: 1, maxLength: 128 }),
    newPassword: Type.String({ minLength: 10, maxLength: 128 }),
  },
  { additionalProperties: false }
);

export const DeleteMeBodySchema = Type.Object(
  { password: Type.Optional(Type.String({ minLength: 1, maxLength: 128 })) },
  { additionalProperties: false }
);

// ============================================================================
// Taxonomy & Places (FR-008 to FR-025, FR-052 to FR-060, FR-099)
// ============================================================================

export const InterestSchema = Type.Object(
  {
    id: UUIDSchema,
    slug: Type.String(),
    name: Type.String(),
    groupId: UUIDSchema,
  },
  { additionalProperties: false }
);
export type Interest = Static<typeof InterestSchema>;

export const TaxonomyGroupSchema = Type.Object(
  {
    id: UUIDSchema,
    slug: Type.String(),
    name: Type.String(),
    interests: Type.Array(InterestSchema),
  },
  { additionalProperties: false }
);

export const TaxonomySchema = Type.Object(
  { groups: Type.Array(TaxonomyGroupSchema) },
  { additionalProperties: false }
);
export type Taxonomy = Static<typeof TaxonomySchema>;

export const CategoryRefSchema = Type.Object(
  {
    id: UUIDSchema,
    slug: Type.String(),
    name: Type.String(),
    groupId: UUIDSchema,
    groupName: Type.String(),
  },
  { additionalProperties: false }
);

export const RatingSummarySchema = Type.Object(
  {
    travelbuddy: Type.Object(
      {
        average: Type.Union([Type.Number(), Type.Null()]),
        count: Type.Integer({ minimum: 0 }),
      },
      { additionalProperties: false }
    ),
    external: Type.Union([
      Type.Object(
        {
          average: Type.Number(),
          count: Type.Integer({ minimum: 0 }),
          source: Type.String(),
          asOf: ISODateSchema,
        },
        { additionalProperties: false }
      ),
      Type.Null(),
    ]),
  },
  { additionalProperties: false }
);

export const PhotoSchema = Type.Object(
  {
    id: UUIDSchema,
    source: Type.Union([Type.Literal('curated'), Type.Literal('community')]),
    urls: Type.Object(
      {
        thumb: Type.String({ format: 'uri' }),
        medium: Type.String({ format: 'uri' }),
        large: Type.String({ format: 'uri' }),
      },
      { additionalProperties: false }
    ),
    width: Type.Integer({ minimum: 1 }),
    height: Type.Integer({ minimum: 1 }),
    credit: Type.Union([Type.String(), Type.Null()]),
    reviewId: Type.Union([UUIDSchema, Type.Null()]),
  },
  { additionalProperties: false }
);
export type Photo = Static<typeof PhotoSchema>;

export const OpeningHoursSchema = Type.Object(
  {
    periods: Type.Array(
      Type.Object(
        {
          day: Type.Integer({ minimum: 0, maximum: 6 }),
          opens: Type.String({ pattern: '^\\d{2}:\\d{2}$' }),
          closes: Type.String({ pattern: '^\\d{2}:\\d{2}$' }),
        },
        { additionalProperties: false }
      )
    ),
  },
  { additionalProperties: false }
);
export type OpeningHours = Static<typeof OpeningHoursSchema>;

export const PlaceSummarySchema = Type.Object(
  {
    id: UUIDSchema,
    name: Type.String(),
    location: CoordinatesSchema,
    locality: Type.Union([Type.String(), Type.Null()]),
    categories: Type.Array(CategoryRefSchema),
    rating: RatingSummarySchema,
    thumbnailUrl: Type.Union([Type.String({ format: 'uri' }), Type.Null()]),
    openingHours: Type.Optional(Type.Union([OpeningHoursSchema, Type.Null()])),
    straightLineM: Type.Optional(Type.Number({ minimum: 0 })),
  },
  { additionalProperties: false }
);
export type PlaceSummary = Static<typeof PlaceSummarySchema>;

export const PlaceSchema = Type.Composite(
  [
    PlaceSummarySchema,
    Type.Object({
      description: Type.Union([Type.String(), Type.Null()]),
      address: Type.Union([Type.String(), Type.Null()]),
      openingHours: Type.Union([OpeningHoursSchema, Type.Null()]),
      interests: Type.Array(InterestSchema),
      photos: Type.Array(PhotoSchema),
    }),
  ],
  { additionalProperties: false }
);
export type Place = Static<typeof PlaceSchema>;

export const PlaceMarkerSchema = Type.Object(
  {
    id: UUIDSchema,
    name: Type.String(),
    location: CoordinatesSchema,
    groupId: Type.Union([UUIDSchema, Type.Null()]),
  },
  { additionalProperties: false }
);

// ============================================================================
// Itineraries & Routes (FR-026 to FR-051, FR-100 to FR-103)
// ============================================================================

export const PickSchema = Type.Object(
  {
    groupId: UUIDSchema,
    interestIds: Type.Array(UUIDSchema),
  },
  { additionalProperties: false }
);
export type Pick = Static<typeof PickSchema>;

export const StartPointSchema = Type.Composite(
  [
    CoordinatesSchema,
    Type.Object({ label: Type.Optional(Type.String({ maxLength: 120 })) }),
  ],
  { additionalProperties: false }
);

export const StopReasonSchema = Type.Object(
  {
    kind: Type.Union([
      Type.Literal('interest'),
      Type.Literal('all_in_group'),
      Type.Literal('group_only'),
      Type.Literal('manual'),
      Type.Literal('alternative'),
    ]),
    matchedInterestIds: Type.Array(UUIDSchema),
    groupId: Type.Union([UUIDSchema, Type.Null()]),
    label: Type.String(),
  },
  { additionalProperties: false }
);
export type StopReason = Static<typeof StopReasonSchema>;

export const RouteSourceSchema = Type.Union([
  Type.Literal('road'),
  Type.Literal('estimated'),
]);

export const RouteLegSummarySchema = Type.Object(
  {
    distanceM: Type.Number({ minimum: 0 }),
    durationS: Type.Number({ minimum: 0 }),
    source: RouteSourceSchema,
  },
  { additionalProperties: false }
);

export const StopSchema = Type.Object(
  {
    id: Type.Union([UUIDSchema, Type.Null()]),
    position: Type.Integer({ minimum: 1 }),
    place: PlaceSummarySchema,
    plannedMinutes: Type.Union([Type.Integer({ minimum: 1 }), Type.Null()]),
    reason: Type.Union([StopReasonSchema, Type.Null()]),
    legToNext: Type.Union([RouteLegSummarySchema, Type.Null()]),
  },
  { additionalProperties: false }
);

export const DaySchema = Type.Object(
  {
    dayNo: Type.Integer({ minimum: 1, maximum: 14 }),
    date: ISODateSchema,
    stops: Type.Array(StopSchema),
  },
  { additionalProperties: false }
);

export const WarningSchema = Type.Object(
  {
    code: Type.Union([
      Type.Literal('routing_estimated'),
      Type.Literal('fewer_places_than_requested'),
      Type.Literal('group_only_fillers_used'),
      Type.Literal('outside_opening_hours'),
    ]),
    message: Type.String(),
  },
  { additionalProperties: false }
);

export const GenerateItineraryBodySchema = Type.Object(
  {
    start: StartPointSchema,
    startDate: ISODateSchema,
    days: Type.Integer({ minimum: 1, maximum: 14 }),
    radiusM: Type.Number({ minimum: 1000, maximum: 100000 }),
    picks: Type.Array(PickSchema, { minItems: 1, maxItems: 11 }),
    stopsPerDay: Type.Optional(Type.Integer({ minimum: 3, maximum: 5, default: 4 })),
  },
  { additionalProperties: false }
);
export type GenerateItineraryBody = Static<typeof GenerateItineraryBodySchema>;

export const ItineraryDraftSchema = Type.Object(
  {
    title: Type.Union([Type.String({ maxLength: 80 }), Type.Null()]),
    start: StartPointSchema,
    startDate: ISODateSchema,
    radiusM: Type.Number(),
    picks: Type.Array(PickSchema),
    days: Type.Array(DaySchema),
    warnings: Type.Array(WarningSchema),
  },
  { additionalProperties: false }
);
export type ItineraryDraft = Static<typeof ItineraryDraftSchema>;

export const StopInputSchema = Type.Object(
  {
    placeId: UUIDSchema,
    plannedMinutes: Type.Optional(Type.Union([Type.Integer({ minimum: 1 }), Type.Null()])),
  },
  { additionalProperties: false }
);

export const DayInputSchema = Type.Object(
  {
    dayNo: Type.Integer({ minimum: 1, maximum: 14 }),
    stops: Type.Array(StopInputSchema, { minItems: 1, maxItems: 8 }),
  },
  { additionalProperties: false }
);

export const ItineraryInputSchema = Type.Object(
  {
    title: Type.Optional(Type.String({ maxLength: 80 })),
    start: StartPointSchema,
    startDate: ISODateSchema,
    radiusM: Type.Number({ minimum: 1000, maximum: 100000 }),
    picks: Type.Array(PickSchema, { minItems: 1, maxItems: 11 }),
    days: Type.Array(DayInputSchema, { minItems: 1, maxItems: 14 }),
  },
  { additionalProperties: false }
);
export type ItineraryInput = Static<typeof ItineraryInputSchema>;

export const ItinerarySchema = Type.Object(
  {
    id: UUIDSchema,
    version: Type.Integer({ minimum: 1 }),
    title: Type.Union([Type.String({ maxLength: 80 }), Type.Null()]),
    start: StartPointSchema,
    startDate: ISODateSchema,
    radiusM: Type.Number(),
    picks: Type.Array(PickSchema),
    days: Type.Array(DaySchema),
    createdAt: ISODateTimeSchema,
    updatedAt: ISODateTimeSchema,
  },
  { additionalProperties: false }
);
export type Itinerary = Static<typeof ItinerarySchema>;

export const RouteLegSchema = Type.Object(
  {
    fromPlaceId: UUIDSchema,
    toPlaceId: UUIDSchema,
    distanceM: Type.Number({ minimum: 0 }),
    durationS: Type.Number({ minimum: 0 }),
    source: RouteSourceSchema,
    geometry: Type.Union([Type.String(), Type.Null()]),
  },
  { additionalProperties: false }
);

export const DirectionsBodySchema = Type.Object(
  { origin: CoordinatesSchema, destination: CoordinatesSchema },
  { additionalProperties: false }
);

export const DirectionsResponseSchema = Type.Object(
  {
    distanceM: Type.Number({ minimum: 0 }),
    durationS: Type.Number({ minimum: 0 }),
    source: RouteSourceSchema,
    geometry: Type.Union([Type.String(), Type.Null()]),
  },
  { additionalProperties: false }
);

// ============================================================================
// Live Trips & Alternatives (FR-061 to FR-083, FR-096 to FR-098)
// ============================================================================

export const StopStatusSchema = Type.Union([
  Type.Literal('upcoming'),
  Type.Literal('current'),
  Type.Literal('visited'),
  Type.Literal('skipped'),
]);
export type StopStatus = Static<typeof StopStatusSchema>;

export const LiveTripStopSchema = Type.Object(
  {
    id: UUIDSchema,
    placeId: UUIDSchema,
    place: PlaceSummarySchema,
    position: Type.Integer({ minimum: 1 }),
    status: StopStatusSchema,
    visitedAt: Type.Union([ISODateTimeSchema, Type.Null()]),
    visitedBy: Type.Union([Type.Literal('auto'), Type.Literal('manual'), Type.Null()]),
  },
  { additionalProperties: false }
);
export type LiveTripStop = Static<typeof LiveTripStopSchema>;

export const LiveTripSchema = Type.Object(
  {
    id: UUIDSchema,
    itineraryId: UUIDSchema,
    dayNo: Type.Integer({ minimum: 1, maximum: 14 }),
    status: Type.Union([Type.Literal('active'), Type.Literal('ended')]),
    startedAt: ISODateTimeSchema,
    endedAt: Type.Union([ISODateTimeSchema, Type.Null()]),
    currentStopId: Type.Union([UUIDSchema, Type.Null()]),
    allStopsResolved: Type.Boolean(),
    version: Type.Integer({ minimum: 1 }),
    stops: Type.Array(LiveTripStopSchema),
  },
  { additionalProperties: false }
);
export type LiveTrip = Static<typeof LiveTripSchema>;

export const WsTicketResponseSchema = Type.Object(
  {
    ticket: Type.String(),
    expiresInS: Type.Literal(30),
    wsPath: Type.String(),
  },
  { additionalProperties: false }
);

export const AlternativeResultSchema = Type.Object(
  {
    place: PlaceSummarySchema,
    straightLineM: Type.Number({ minimum: 0 }),
    score: Type.Number(),
    reason: StopReasonSchema,
  },
  { additionalProperties: false }
);
export type AlternativeResult = Static<typeof AlternativeResultSchema>;

export const AlternativesSearchBodySchema = Type.Object(
  {
    origin: CoordinatesSchema,
    limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 20, default: 10 })),
    groupIds: Type.Optional(Type.Array(UUIDSchema)),
    interestIds: Type.Optional(Type.Array(UUIDSchema)),
    maxStraightLineM: Type.Optional(Type.Number({ minimum: 100, maximum: 50000, default: 5000 })),
  },
  { additionalProperties: false }
);

export const ApplyAlternativeBodySchema = Type.Object(
  {
    placeId: UUIDSchema,
    mode: Type.Union([Type.Literal('replace'), Type.Literal('add')]),
    replaceStopId: Type.Optional(UUIDSchema),
    position: Type.Optional(Type.Integer({ minimum: 1 })),
    expectedVersion: Type.Integer({ minimum: 1 }),
  },
  { additionalProperties: false }
);

export const MarkStopBodySchema = Type.Object(
  {
    status: Type.Union([
      Type.Literal('visited'),
      Type.Literal('skipped'),
      Type.Literal('upcoming'),
    ]),
    expectedVersion: Type.Integer({ minimum: 1 }),
  },
  { additionalProperties: false }
);

// ============================================================================
// Native WebSocket Protocol Envelopes (Section 5)
// ============================================================================

export const WsClientAuthSchema = Type.Object(
  {
    type: Type.Literal('auth'),
    payload: Type.Object({ ticket: Type.String({ minLength: 1 }) }, { additionalProperties: false }),
  },
  { additionalProperties: false }
);

export const WsClientPingSchema = Type.Object(
  {
    type: Type.Literal('ping'),
    payload: Type.Optional(
      Type.Object({ ts: Type.Optional(ISODateTimeSchema) }, { additionalProperties: false })
    ),
  },
  { additionalProperties: false }
);

export const WsClientPositionSchema = Type.Object(
  {
    type: Type.Literal('position'),
    payload: Type.Object(
      {
        lat: Type.Number({ minimum: -90, maximum: 90 }),
        lng: Type.Number({ minimum: -180, maximum: 180 }),
        accuracyM: Type.Number({ minimum: 0 }),
        ts: ISODateTimeSchema,
      },
      { additionalProperties: false }
    ),
  },
  { additionalProperties: false }
);

export const WsClientAlternativesRequestSchema = Type.Object(
  {
    type: Type.Literal('alternatives.request'),
    requestId: Type.String({ minLength: 1, maxLength: 80 }),
    payload: Type.Object(
      {
        limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 20 })),
        groupIds: Type.Optional(Type.Array(UUIDSchema)),
        interestIds: Type.Optional(Type.Array(UUIDSchema)),
        maxStraightLineM: Type.Optional(Type.Number({ minimum: 100, maximum: 50000 })),
      },
      { additionalProperties: false }
    ),
  },
  { additionalProperties: false }
);

export const WsClientStopMarkSchema = Type.Object(
  {
    type: Type.Literal('stop.mark'),
    requestId: Type.String({ minLength: 1, maxLength: 80 }),
    payload: Type.Object(
      {
        stopId: UUIDSchema,
        status: Type.Union([
          Type.Literal('visited'),
          Type.Literal('skipped'),
          Type.Literal('upcoming'),
        ]),
        expectedVersion: Type.Integer({ minimum: 1 }),
        idempotencyKey: Type.String({ minLength: 1, maxLength: 80 }),
      },
      { additionalProperties: false }
    ),
  },
  { additionalProperties: false }
);

export const WsClientMessageSchema = Type.Union([
  WsClientAuthSchema,
  WsClientPingSchema,
  WsClientPositionSchema,
  WsClientAlternativesRequestSchema,
  WsClientStopMarkSchema,
]);
export type WsClientMessage = Static<typeof WsClientMessageSchema>;

export const WsServerMessageSchema = Type.Union([
  Type.Object(
    {
      type: Type.Literal('pong'),
      payload: Type.Object({ ts: ISODateTimeSchema }, { additionalProperties: false }),
    },
    { additionalProperties: false }
  ),
  Type.Object(
    { type: Type.Literal('trip.state'), payload: LiveTripSchema },
    { additionalProperties: false }
  ),
  Type.Object(
    {
      type: Type.Literal('arrival.detected'),
      payload: Type.Object(
        { stopId: UUIDSchema, visitedAt: ISODateTimeSchema },
        { additionalProperties: false }
      ),
    },
    { additionalProperties: false }
  ),
  Type.Object(
    {
      type: Type.Literal('alternatives.response'),
      requestId: Type.String(),
      payload: Type.Union([
        Type.Object(
          { ok: Type.Literal(true), items: Type.Array(AlternativeResultSchema) },
          { additionalProperties: false }
        ),
        Type.Object(
          { ok: Type.Literal(false), code: Type.String() },
          { additionalProperties: false }
        ),
      ]),
    },
    { additionalProperties: false }
  ),
  Type.Object(
    {
      type: Type.Literal('stop.mark.ack'),
      requestId: Type.String(),
      payload: Type.Union([
        Type.Object(
          { ok: Type.Literal(true), trip: LiveTripSchema },
          { additionalProperties: false }
        ),
        Type.Object(
          {
            ok: Type.Literal(false),
            code: Type.String(),
            latest: Type.Optional(LiveTripSchema),
          },
          { additionalProperties: false }
        ),
      ]),
    },
    { additionalProperties: false }
  ),
  Type.Object(
    {
      type: Type.Literal('session.closed'),
      payload: Type.Object(
        {
          reason: Type.Union([
            Type.Literal('trip_ended'),
            Type.Literal('superseded'),
            Type.Literal('idle_timeout'),
          ]),
        },
        { additionalProperties: false }
      ),
    },
    { additionalProperties: false }
  ),
  Type.Object(
    {
      type: Type.Literal('error'),
      requestId: Type.Optional(Type.String()),
      payload: Type.Object(
        { code: Type.String(), message: Type.String() },
        { additionalProperties: false }
      ),
    },
    { additionalProperties: false }
  ),
]);
export type WsServerMessage = Static<typeof WsServerMessageSchema>;

// ============================================================================
// Reviews & Media Uploads (FR-084 to FR-095, FR-105, FR-106)
// ============================================================================

export const ReviewAuthorSchema = Type.Object(
  {
    id: UUIDSchema,
    username: UsernameSchema,
    displayName: Type.String(),
    avatarUrl: Type.Union([Type.String({ format: 'uri' }), Type.Null()]),
  },
  { additionalProperties: false }
);

export const ReviewSchema = Type.Object(
  {
    id: UUIDSchema,
    placeId: UUIDSchema,
    author: ReviewAuthorSchema,
    rating: Type.Integer({ minimum: 1, maximum: 5 }),
    body: Type.Union([Type.String({ maxLength: 2000 }), Type.Null()]),
    photos: Type.Array(PhotoSchema),
    createdAt: ISODateTimeSchema,
    updatedAt: ISODateTimeSchema,
    isMine: Type.Boolean(),
  },
  { additionalProperties: false }
);
export type Review = Static<typeof ReviewSchema>;

export const MediaPurposeSchema = Type.Union([
  Type.Literal('review_photo'),
  Type.Literal('profile_image'),
]);
export type MediaPurpose = Static<typeof MediaPurposeSchema>;

export const MediaRejectionReasonSchema = Type.Union([
  Type.Literal('unsupported_type'),
  Type.Literal('too_large'),
  Type.Literal('corrupt'),
  Type.Literal('unsafe'),
]);

export const MediaUploadSchema = Type.Object(
  {
    id: UUIDSchema,
    purpose: MediaPurposeSchema,
    status: Type.Union([
      Type.Literal('pending_upload'),
      Type.Literal('processing'),
      Type.Literal('ready'),
      Type.Literal('rejected'),
    ]),
    rejectionReason: Type.Union([MediaRejectionReasonSchema, Type.Null()]),
    photo: Type.Union([PhotoSchema, Type.Null()]),
    avatarUrls: Type.Union([
      Type.Object(
        {
          thumb: Type.String({ format: 'uri' }),
          medium: Type.String({ format: 'uri' }),
        },
        { additionalProperties: false }
      ),
      Type.Null(),
    ]),
  },
  { additionalProperties: false }
);
export type MediaUpload = Static<typeof MediaUploadSchema>;

export const CreateMediaUploadBodySchema = Type.Object(
  {
    contentType: Type.Union([
      Type.Literal('image/jpeg'),
      Type.Literal('image/png'),
      Type.Literal('image/webp'),
    ]),
    sizeBytes: Type.Integer({ minimum: 1, maximum: 8388608 }),
    purpose: MediaPurposeSchema,
  },
  { additionalProperties: false }
);

export const InternalMediaResultBodySchema = Type.Object(
  {
    uploadId: UUIDSchema,
    status: Type.Union([Type.Literal('ready'), Type.Literal('rejected')]),
    rejectionReason: Type.Optional(MediaRejectionReasonSchema),
    width: Type.Optional(Type.Integer({ minimum: 1 })),
    height: Type.Optional(Type.Integer({ minimum: 1 })),
    variants: Type.Optional(
      Type.Array(
        Type.Object(
          {
            name: Type.Union([
              Type.Literal('thumb'),
              Type.Literal('medium'),
              Type.Literal('large'),
            ]),
            key: Type.String(),
            width: Type.Integer({ minimum: 1 }),
            height: Type.Integer({ minimum: 1 }),
            bytes: Type.Integer({ minimum: 1 }),
          },
          { additionalProperties: false }
        )
      )
    ),
  },
  { additionalProperties: false }
);
export type InternalMediaResultBody = Static<typeof InternalMediaResultBodySchema>;