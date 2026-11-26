'use client';

import type { Pick as TaxonomyPick, Taxonomy } from '@travelbuddy/contracts';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { MapView } from '@/components/map/MapView';
import { Icon } from '@/components/svg/Icon';
import {
  Button,
  Chip,
  IconButton,
  Note,
  SelectChip,
  TextButton,
} from '@/components/ui';
import { api, isApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import {
  formatApiErrorMessage,
  formatShortDate,
  getCachedTaxonomy,
  getDefaultStartDate,
  GOA_PRESET_STARTS,
  setCachedTaxonomy,
  setPlannerDraft,
} from './draftStore';
import { StartPointPickerSheet, type StartPointValue } from './StartPointPickerSheet';

const DEFAULT_START: StartPointValue = {
  lat: GOA_PRESET_STARTS[0]!.lat,
  lng: GOA_PRESET_STARTS[0]!.lng,
  label: GOA_PRESET_STARTS[0]!.label,
  sourceKind: 'preset',
};

/**
 * 3-step trip planner Steps 1 & 2 (/plan) matching docs/designs/plan-trips.html.
 * Step 3 renders the generated ItineraryDraft at /itineraries/draft.
 */
export function PlannerWizard() {
  const router = useRouter();
  const { status: authStatus } = useAuth();

  const [step, setStep] = useState<1 | 2>(1);
  const [startPoint, setStartPoint] = useState<StartPointValue>(DEFAULT_START);
  const [pickerOpen, setPickerOpen] = useState(false);

  const [startDate, setStartDate] = useState<string>(() => getDefaultStartDate());
  const [days, setDays] = useState<number>(2);
  const [radiusKm, setRadiusKm] = useState<number>(25);
  const [stopsPerDay, setStopsPerDay] = useState<3 | 4 | 5>(4);

  const [taxonomy, setTaxonomy] = useState<Taxonomy | null>(() => getCachedTaxonomy());
  const [taxonomyLoading, setTaxonomyLoading] = useState<boolean>(false);
  const [taxonomyError, setTaxonomyError] = useState<string | null>(null);

  const [selectedGroups, setSelectedGroups] = useState<Set<string>>(() => new Set());
  const [selectedInterestsByGroup, setSelectedInterestsByGroup] = useState<
    Record<string, Set<string>>
  >({});

  const [generating, setGenerating] = useState(false);
  const [generateError, setGenerateError] = useState<{
    message: string;
    action?: 'step1' | 'login' | 'retry';
  } | null>(null);

  const loadTaxonomy = useCallback(async (signal?: AbortSignal) => {
    setTaxonomyLoading(true);
    setTaxonomyError(null);
    try {
      const data = await api.places.getTaxonomy(signal);
      if (signal?.aborted) return;
      setCachedTaxonomy(data);
      setTaxonomy(data);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      setTaxonomyError(formatApiErrorMessage(err, 'Could not load place categories.'));
    } finally {
      if (!signal?.aborted) {
        setTaxonomyLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    if (taxonomy) return;
    const controller = new AbortController();
    void loadTaxonomy(controller.signal);
    return () => controller.abort();
  }, [taxonomy, loadTaxonomy]);

  const toggleGroup = (groupId: string) => {
    setSelectedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(groupId)) {
        next.delete(groupId);
      } else {
        next.add(groupId);
      }
      return next;
    });
    setGenerateError(null);
  };

  const toggleInterest = (groupId: string, interestId: string) => {
    setSelectedInterestsByGroup((prev) => {
      const current = new Set(prev[groupId] ?? []);
      if (current.has(interestId)) {
        current.delete(interestId);
      } else {
        current.add(interestId);
      }
      return { ...prev, [groupId]: current };
    });
    setGenerateError(null);
  };

  const checkedGroups = useMemo(() => {
    if (!taxonomy) return [];
    return taxonomy.groups.filter((g) => selectedGroups.has(g.id));
  }, [taxonomy, selectedGroups]);

  const totalSelectedInterests = useMemo(() => {
    let total = 0;
    for (const group of checkedGroups) {
      const set = selectedInterestsByGroup[group.id];
      if (set) {
        total += set.size;
      }
    }
    return total;
  }, [checkedGroups, selectedInterestsByGroup]);

  const handleGenerate = async () => {
    if (checkedGroups.length === 0) {
      setGenerateError({ message: 'Pick at least one kind of place to continue.' });
      return;
    }

    if (authStatus === 'unauthenticated') {
      setGenerateError({
        message: 'Sign in to generate a personalized itinerary.',
        action: 'login',
      });
      return;
    }

    const picks: TaxonomyPick[] = checkedGroups.map((group) => ({
      groupId: group.id,
      interestIds: Array.from(selectedInterestsByGroup[group.id] ?? []),
    }));

    setGenerating(true);
    setGenerateError(null);
    try {
      const draft = await api.itineraries.generate({
        start: {
          lat: startPoint.lat,
          lng: startPoint.lng,
          ...(startPoint.label ? { label: startPoint.label } : {}),
        },
        startDate,
        days,
        radiusM: radiusKm * 1000,
        picks,
        stopsPerDay,
      });
      setPlannerDraft(draft);
      router.push('/itineraries/draft');
    } catch (err) {
      if (isApiError(err)) {
        if (err.code === 'unauthorized' || err.code === 'token_expired') {
          setGenerateError({
            message: 'Please sign in to generate your itinerary.',
            action: 'login',
          });
          return;
        }
        if (err.code === 'outside_service_area') {
          setGenerateError({
            message:
              'That start point is outside our Goa service area. Choose a location inside Goa.',
            action: 'step1',
          });
          return;
        }
        if (err.code === 'no_candidates') {
          setGenerateError({
            message: `No matching places were found within ${radiusKm} km. Try widening your radius or selecting more kinds of places.`,
            action: 'step1',
          });
          return;
        }
        if (err.code === 'invalid_pick') {
          setGenerateError({
            message: 'Some selected categories are outdated. Refresh categories and try again.',
            action: 'retry',
          });
          return;
        }
      }
      setGenerateError({
        message: formatApiErrorMessage(err, 'Could not generate itinerary. Please try again.'),
      });
    } finally {
      setGenerating(false);
    }
  };

  const startSubtitle =
    startPoint.sourceKind === 'gps'
      ? 'Using your current location'
      : startPoint.sourceKind === 'map'
        ? `${startPoint.lat.toFixed(3)}, ${startPoint.lng.toFixed(3)}`
        : 'Starting point in Goa';

  return (
    <div className="flex-1 min-h-0 flex flex-col bg-[var(--salt)]">
      {/* Top App Bar */}
      <header className="flex items-center gap-1 px-[10px] pl-[6px] min-h-[54px] flex-none">
        {step === 1 ? (
          <IconButton
            label="Close planner"
            onClick={() => {
              router.push('/trips');
            }}
          >
            <Icon name="x" />
          </IconButton>
        ) : (
          <IconButton label="Back to start and dates" onClick={() => setStep(1)}>
            <Icon name="back" />
          </IconButton>
        )}
        <h1 className="text-[20px] font-bold flex-1 leading-[1.1]">Plan a trip</h1>
        <span className="text-[12px] text-[var(--ink2)] font-medium pr-2 tn">
          Step {step} of 3
        </span>
      </header>

      {/* Progress steps */}
      <div className="flex gap-[6px] px-5 flex-none" aria-hidden="true">
        <i className="flex-1 h-[4px] rounded-[2px] bg-[var(--azul)]" />
        <i
          className={`flex-1 h-[4px] rounded-[2px] ${
            step >= 2 ? 'bg-[var(--azul)]' : 'bg-[var(--line)]'
          }`}
        />
        <i className="flex-1 h-[4px] rounded-[2px] bg-[var(--line)]" />
      </div>

      {step === 1 ? (
        <>
          <div className="flex-1 min-h-0 overflow-y-auto no-scrollbar px-5 pb-5">
            <h2 className="text-[20px] font-bold leading-[1.15] mt-5 mb-2.5">
              Where do you start?
            </h2>

            <div className="rounded-[18px] overflow-hidden shadow-[0_0_0_1px_var(--line)] bg-white">
              <div
                className="h-[120px] w-full relative cursor-pointer"
                onClick={() => setPickerOpen(true)}
              >
                <MapView
                  key={`${startPoint.lat}-${startPoint.lng}`}
                  center={{ lat: startPoint.lat, lng: startPoint.lng }}
                  zoom={12}
                  markers={[
                    {
                      id: 'plan-start-marker',
                      lat: startPoint.lat,
                      lng: startPoint.lng,
                      kind: 'start',
                    },
                  ]}
                />
              </div>
              <div className="flex items-center gap-3 px-[14px] py-[12px]">
                <Icon name="pin" className="text-[var(--azul)]" />
                <div className="flex-1 min-w-0">
                  <b className="block text-[14.5px] font-bold truncate">
                    {startPoint.label || 'Pinned location'}
                  </b>
                  <div className="text-[12px] text-[var(--ink2)] truncate">{startSubtitle}</div>
                </div>
                <TextButton onClick={() => setPickerOpen(true)}>Change</TextButton>
              </div>
            </div>

            <h2 className="text-[20px] font-bold leading-[1.15] mt-6 mb-2.5">
              When and for how long?
            </h2>
            <div className="flex items-stretch gap-2.5">
              <label className="relative flex-[1.3] h-[52px] rounded-[14px] border-[1.5px] border-[var(--line)] bg-white px-[14px] flex items-center gap-2.5 cursor-pointer focus-within:border-[var(--azul)] focus-within:shadow-[0_0_0_3px_var(--azul-t)]">
                <Icon name="cal" size="sm" className="text-[var(--azul)]" />
                <span className="sr-only">Start date</span>
                <span className="tn text-[15px] font-medium whitespace-nowrap">
                  {formatShortDate(startDate)}
                </span>
                <input
                  type="date"
                  aria-label="Start date"
                  value={startDate}
                  onChange={(e) => {
                    if (e.target.value) setStartDate(e.target.value);
                  }}
                  className="absolute inset-0 opacity-0 w-full h-full cursor-pointer"
                />
              </label>

              <div className="flex-1 flex items-center justify-between h-[52px] rounded-[14px] border-[1.5px] border-[var(--line)] bg-white">
                <button
                  type="button"
                  aria-label="Fewer days"
                  disabled={days <= 1}
                  onClick={() => setDays((d) => Math.max(1, d - 1))}
                  className="w-[44px] h-full grid place-items-center text-[var(--azul)] disabled:text-[var(--ink3)]"
                >
                  <Icon name="minus" />
                </button>
                <b className="font-[family-name:var(--f-d)] text-[16px] font-bold whitespace-nowrap tn">
                  {days} {days === 1 ? 'day' : 'days'}
                </b>
                <button
                  type="button"
                  aria-label="More days"
                  disabled={days >= 14}
                  onClick={() => setDays((d) => Math.min(14, d + 1))}
                  className="w-[44px] h-full grid place-items-center text-[var(--azul)] disabled:text-[var(--ink3)]"
                >
                  <Icon name="plus" />
                </button>
              </div>
            </div>

            <div className="flex items-center gap-3 mt-6 mb-0.5">
              <h2 className="text-[20px] font-bold leading-[1.15] flex-1">How far will you go?</h2>
              <b className="text-[20px] font-bold text-[var(--azul)] tn">{radiusKm} km</b>
            </div>
            <input
              type="range"
              min={1}
              max={100}
              value={radiusKm}
              onChange={(e) => setRadiusKm(Number(e.target.value))}
              aria-label="Maximum distance in kilometres"
              className="w-full h-[32px] accent-[var(--azul)]"
            />
            <div className="flex justify-between text-[12px] text-[var(--ink3)] -mt-1 tn">
              <span>1 km</span>
              <span>100 km</span>
            </div>
            <p className="text-[12px] text-[var(--ink2)] mt-2.5 leading-[1.4]">
              Measured in a straight line from where you start. We also check the road distance for
              each day.
            </p>

            <div className="mt-5">
              <div className="flex items-center justify-between mb-2">
                <h2 className="text-[16px] font-bold">Stops per day</h2>
                <span className="text-[12px] text-[var(--ink3)]">3 to 5 stops</span>
              </div>
              <div className="flex gap-2" role="group" aria-label="Stops per day">
                {([3, 4, 5] as const).map((count) => (
                  <Chip
                    key={count}
                    active={stopsPerDay === count}
                    onClick={() => setStopsPerDay(count)}
                    className="flex-1 justify-center"
                  >
                    {count} stops
                  </Chip>
                ))}
              </div>
            </div>
          </div>

          <div className="flex-none px-5 pt-3 pb-4 bg-white border-t border-[var(--line)]">
            <Button onClick={() => setStep(2)}>Next: pick interests</Button>
          </div>
        </>
      ) : (
        <>
          <div className="flex-1 min-h-0 overflow-y-auto no-scrollbar px-5 pb-5">
            <h2 className="text-[27px] font-bold leading-[1.08] tracking-[-0.028em] mt-[18px] mb-[6px]">
              What are you into?
            </h2>
            <p className="text-[15px] text-[var(--ink2)] leading-[1.45]">
              Pick the kinds of places first, then narrow down to what you really want.
            </p>

            {authStatus === 'unauthenticated' ? (
              <Note variant="warn" className="mt-4">
                <div className="flex items-center justify-between gap-2">
                  <span>Sign in is required to generate an itinerary.</span>
                  <Link
                    href="/login?next=/plan"
                    className="font-bold underline whitespace-nowrap"
                  >
                    Sign in
                  </Link>
                </div>
              </Note>
            ) : null}

            {taxonomyLoading && !taxonomy ? (
              <div className="mt-5 space-y-3" aria-label="Loading categories">
                <div className="h-5 w-32 rounded bg-[var(--line)] animate-pulse" />
                <div className="flex flex-wrap gap-2">
                  {[1, 2, 3, 4, 5, 6].map((n) => (
                    <div
                      key={n}
                      className="h-10 w-24 rounded-[20px] bg-[var(--line)] animate-pulse"
                    />
                  ))}
                </div>
              </div>
            ) : taxonomyError ? (
              <div className="mt-5 space-y-3">
                <Note variant="err">{taxonomyError}</Note>
                <Button variant="alt" size="sm" fullWidth={false} onClick={() => void loadTaxonomy()}>
                  Retry
                </Button>
              </div>
            ) : taxonomy ? (
              <>
                <div className="font-[family-name:var(--f-d)] text-[16px] font-bold mt-[22px] mb-[10px]">
                  Kinds of places
                </div>
                <div className="flex flex-wrap gap-2">
                  {taxonomy.groups.map((group) => (
                    <SelectChip
                      key={group.id}
                      label={group.name}
                      checked={selectedGroups.has(group.id)}
                      onChange={() => toggleGroup(group.id)}
                    />
                  ))}
                </div>

                {checkedGroups.length > 0 ? (
                  <>
                    <div className="font-[family-name:var(--f-d)] text-[16px] font-bold mt-[22px] mb-[10px]">
                      Narrow it down
                      <small className="font-[family-name:var(--f-b)] font-medium text-[13px] text-[var(--ink3)] ml-1.5">
                        Optional
                      </small>
                    </div>

                    {checkedGroups.map((group) => {
                      const pickedIds = selectedInterestsByGroup[group.id];
                      const pickedCount = pickedIds ? pickedIds.size : 0;
                      return (
                        <section key={group.id} className="mb-4">
                          <h4 className="text-[14.5px] font-bold text-[var(--azul-d)] mb-2">
                            {group.name}
                          </h4>
                          {group.interests.length > 0 ? (
                            <div className="flex flex-wrap gap-2">
                              {group.interests.map((interest) => (
                                <SelectChip
                                  key={interest.id}
                                  sub
                                  label={interest.name}
                                  checked={pickedIds?.has(interest.id) ?? false}
                                  onChange={() => toggleInterest(group.id, interest.id)}
                                />
                              ))}
                            </div>
                          ) : null}
                          {pickedCount === 0 ? (
                            <Note variant="info" className="mt-2 text-[12px]">
                              No interest picked. Any {group.name} place can appear, after your
                              specific picks.
                            </Note>
                          ) : null}
                        </section>
                      );
                    })}
                  </>
                ) : null}

                <p className="text-[12px] text-[var(--ink2)] mt-1 mb-5">
                  Skip the interests inside a kind to include any place of that kind.
                </p>
              </>
            ) : null}

            {generateError ? (
              <div className="mt-2 space-y-2">
                <Note variant="err">{generateError.message}</Note>
                {generateError.action === 'step1' ? (
                  <Button variant="alt" size="sm" fullWidth={false} onClick={() => setStep(1)}>
                    Adjust start or radius
                  </Button>
                ) : generateError.action === 'login' ? (
                  <Link
                    href="/login?next=/plan"
                    className="inline-flex items-center justify-center h-[40px] px-4 rounded-[12px] bg-[var(--azul)] text-white text-[13.5px] font-bold"
                  >
                    Go to Sign in
                  </Link>
                ) : generateError.action === 'retry' ? (
                  <Button
                    variant="alt"
                    size="sm"
                    fullWidth={false}
                    onClick={() => void loadTaxonomy()}
                  >
                    Refresh categories
                  </Button>
                ) : null}
              </div>
            ) : null}
          </div>

          <div className="flex-none px-5 pt-3 pb-4 bg-white border-t border-[var(--line)]">
            <div className="text-[12px] text-[var(--ink2)] tn mb-2 text-center font-semibold">
              Groups {checkedGroups.length} · Interests {totalSelectedInterests}
            </div>
            <Button
              loading={generating}
              disabled={checkedGroups.length === 0 || taxonomyLoading}
              onClick={() => void handleGenerate()}
            >
              {generating ? 'Creating itinerary…' : 'Create itinerary'}
            </Button>
          </div>
        </>
      )}

      <StartPointPickerSheet
        open={pickerOpen}
        value={startPoint}
        onClose={() => setPickerOpen(false)}
        onConfirm={(next) => {
          setStartPoint(next);
          setPickerOpen(false);
          setGenerateError(null);
        }}
      />
    </div>
  );
}
