'use client';

import type { Pick as TaxonomyPick, Taxonomy } from '@travelbuddy/contracts';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { MapView } from '@/components/map/MapView';
import { resolveCategoryPinTheme } from '@/components/map/categoryPins';
import { Icon, resolveGroupIconName } from '@/components/svg/Icon';
import {
  Button,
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
  const dateInputRef = useRef<HTMLInputElement | null>(null);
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
    <div className="flex-1 min-h-0 flex flex-col bg-[var(--bg)]">
      {/* Top App Bar & Step Bar matching travelbuddy.html (#plan) */}
      <div className="flex-1 min-h-0 overflow-y-auto no-scrollbar px-5 pb-5 pt-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            {step === 2 ? (
              <IconButton
                label="Back to start and dates"
                onClick={() => setStep(1)}
                className="-ml-2"
              >
                <Icon name="back" size="sm" />
              </IconButton>
            ) : (
              /* eslint-disable-next-line @next/next/no-img-element */
              <img
                src="/favicon.svg"
                alt=""
                aria-hidden="true"
                className="w-[34px] h-[34px] rounded-[9px] border border-[var(--line)] flex-none bg-white"
              />
            )}
            <h1 className="text-[20px] font-semibold tracking-[-0.02em] leading-[1.2] text-[var(--tx)] truncate">
              {step === 1 ? 'Plan a trip' : 'Your interests'}
            </h1>
          </div>
          <span className="text-[13px] text-[var(--mu)] tn shrink-0">
            Step {step} of 3
          </span>
        </div>

        {/* Progress steps (.step) */}
        <div className="flex gap-1.5 mt-3.5 mb-5" aria-hidden="true">
          <i className="flex-1 h-[3px] rounded-[2px] bg-[var(--pri)]" />
          <i
            className={`flex-1 h-[3px] rounded-[2px] ${
              step >= 2 ? 'bg-[var(--pri)]' : 'bg-[var(--line)]'
            }`}
          />
          <i className="flex-1 h-[3px] rounded-[2px] bg-[var(--line)]" />
        </div>

        {step === 1 ? (
          <div>
            <div className="rounded-[var(--r)] overflow-hidden border border-[var(--line)] bg-[var(--surf)]">
              <div
                className="h-[190px] w-full relative cursor-pointer"
                onClick={() => setPickerOpen(true)}
              >
                <MapView
                  key={`${startPoint.lat}-${startPoint.lng}`}
                  center={{ lat: startPoint.lat, lng: startPoint.lng }}
                  zoom={13}
                  hideAttribution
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
              <div className="flex items-center gap-2.5 px-3.5 py-3 border-t border-[var(--line)]">
                <Icon name="pin" size="sm" className="text-[var(--pri)]" />
                <div className="flex-1 min-w-0">
                  <div className="text-[14px] font-semibold text-[var(--tx)] truncate">
                    {startPoint.label || 'Pinned location'}
                  </div>
                  <div className="text-[12px] text-[var(--mu)] truncate">{startSubtitle}</div>
                </div>
                <TextButton onClick={() => setPickerOpen(true)}>Change</TextButton>
              </div>
            </div>

            <h2 className="text-[12px] font-semibold uppercase tracking-[0.04em] text-[var(--mu)] mt-6 mb-2.5">
              When
            </h2>
            <div className="rounded-[var(--r)] border border-[var(--line)] bg-[var(--surf)] divide-y divide-[var(--line)]">
              <div
                onClick={() => {
                  const input = dateInputRef.current;
                  if (!input) return;
                  input.focus();
                  if (typeof input.showPicker === 'function') {
                    try {
                      input.showPicker();
                    } catch {
                      input.click();
                    }
                  } else {
                    input.click();
                  }
                }}
                className="relative flex items-center justify-between px-3.5 min-h-[48px] py-2 cursor-pointer"
              >
                <span className="text-[14px] text-[var(--tx)]">Start date</span>
                <span className="relative inline-flex items-center gap-2 border border-[var(--line)] bg-[var(--sub)] rounded-[10px] px-2.5 py-1.5 text-[13px] font-semibold text-[var(--pri)] tn">
                  <Icon name="cal" size="xs" />
                  <span>{formatShortDate(startDate)}</span>
                  <Icon name="down" size="xs" />
                  <input
                    ref={dateInputRef}
                    type="date"
                    aria-label="Start date"
                    value={startDate}
                    onClick={(e) => {
                      e.stopPropagation();
                      const input = e.currentTarget as HTMLInputElement & { showPicker?: () => void };
                      if (typeof input.showPicker === 'function') {
                        try {
                          input.showPicker();
                        } catch {
                          // Ignore NotAllowedError when triggered programmatically
                        }
                      }
                    }}
                    onChange={(e) => {
                      if (e.target.value) setStartDate(e.target.value);
                    }}
                    className="absolute inset-0 opacity-0 w-full h-full cursor-pointer"
                  />
                </span>
              </div>

              <div className="flex items-center justify-between px-3.5 min-h-[46px] py-2">
                <span className="text-[14px] text-[var(--tx)]">Days</span>
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    aria-label="Fewer days"
                    disabled={days <= 1}
                    onClick={() => setDays((d) => Math.max(1, d - 1))}
                    className="w-[32px] h-[32px] rounded-[8px] border border-[var(--line)] bg-[var(--sub)] grid place-items-center text-[var(--tx)] disabled:opacity-40"
                  >
                    −
                  </button>
                  <b className="text-[14px] font-semibold min-w-[46px] text-center tn">
                    {days} {days === 1 ? 'day' : 'days'}
                  </b>
                  <button
                    type="button"
                    aria-label="More days"
                    disabled={days >= 14}
                    onClick={() => setDays((d) => Math.min(14, d + 1))}
                    className="w-[32px] h-[32px] rounded-[8px] border border-[var(--line)] bg-[var(--sub)] grid place-items-center text-[var(--tx)] disabled:opacity-40"
                  >
                    +
                  </button>
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between mt-6 mb-1">
              <h2 className="text-[12px] font-semibold uppercase tracking-[0.04em] text-[var(--mu)]">
                Travel radius
              </h2>
              <b className="text-[13px] font-semibold text-[var(--pri)] tn">{radiusKm} km</b>
            </div>
            <input
              type="range"
              min={1}
              max={100}
              value={radiusKm}
              onChange={(e) => setRadiusKm(Number(e.target.value))}
              aria-label="Maximum distance in kilometres"
              className="w-full accent-[var(--pri)] my-1.5"
            />
            <div className="flex justify-between text-[11px] text-[var(--mu)] tn">
              <span>1 km</span>
              <span>100 km</span>
            </div>
            <p className="text-[12px] text-[var(--mu)] mt-2 leading-[1.4]">
              Straight line from your start. Road distance is checked per day.
            </p>

            <h2 className="text-[12px] font-semibold uppercase tracking-[0.04em] text-[var(--mu)] mt-6 mb-2.5">
              Stops per day
            </h2>
            <div
              role="group"
              aria-label="Stops per day"
              className="flex p-[3px] rounded-[10px] bg-[var(--sub)]"
            >
              {([3, 4, 5] as const).map((count) => {
                const active = stopsPerDay === count;
                return (
                  <button
                    key={count}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setStopsPerDay(count)}
                    className={`flex-1 h-[34px] text-center px-3 rounded-[8px] text-[13px] whitespace-nowrap transition-all ${
                      active
                        ? 'bg-[var(--surf)] text-[var(--tx)] font-semibold shadow-[0_1px_3px_#0f1c2e22]'
                        : 'text-[var(--mu)] font-medium hover:text-[var(--tx)]'
                    }`}
                  >
                    {count} stops
                  </button>
                );
              })}
            </div>
          </div>
        ) : (
          <div>
            <h2 className="text-[12px] font-medium text-[var(--mu)] mb-2.5">
              1. What kind of places?
            </h2>

            {authStatus === 'unauthenticated' ? (
              <Note variant="warn" className="mb-3">
                <div className="flex items-center justify-between gap-2">
                  <span>Sign in is required to generate an itinerary.</span>
                  <Link
                    href="/login?next=/plan"
                    className="font-medium underline whitespace-nowrap"
                  >
                    Sign in
                  </Link>
                </div>
              </Note>
            ) : null}

            {taxonomyLoading && !taxonomy ? (
              <div className="mt-3 space-y-3" aria-label="Loading categories">
                <div className="grid grid-cols-2 gap-2">
                  {[1, 2, 3, 4, 5, 6].map((n) => (
                    <div
                      key={n}
                      className="h-[56px] rounded-[var(--r)] bg-[var(--bg2)] animate-pulse"
                    />
                  ))}
                </div>
              </div>
            ) : taxonomyError ? (
              <div className="mt-3 space-y-3">
                <Note variant="err">{taxonomyError}</Note>
                <Button variant="alt" size="sm" fullWidth={false} onClick={() => void loadTaxonomy()}>
                  Retry
                </Button>
              </div>
            ) : taxonomy ? (
              <>
                <div className="grid grid-cols-2 gap-2">
                  {taxonomy.groups.map((group) => {
                    const checked = selectedGroups.has(group.id);
                    const theme = resolveCategoryPinTheme(group.slug || group.name);
                    const iconName = resolveGroupIconName(group.slug || group.name);
                    return (
                      <label
                        key={group.id}
                        className={`relative flex items-center gap-2.5 p-3 rounded-[var(--r)] border cursor-pointer transition-colors ${
                          checked
                            ? 'border-[var(--pri)] bg-[var(--pri-s)]'
                            : 'border-[var(--line)] bg-[var(--surf)]'
                        }`}
                      >
                        <input
                          type="checkbox"
                          aria-label={group.name}
                          className="peer sr-only"
                          checked={checked}
                          onChange={() => toggleGroup(group.id)}
                        />
                        <span
                          className="w-[34px] h-[34px] rounded-[9px] grid place-items-center flex-none"
                          style={{
                            backgroundColor: `${theme.color}22`,
                            color: theme.color,
                          }}
                          aria-hidden="true"
                        >
                          <Icon name={iconName} size="sm" />
                        </span>
                        <span className="min-w-0 pr-3">
                          <b className="block text-[13px] font-medium text-[var(--tx)] truncate">
                            {group.name}
                          </b>
                          <i className="not-italic text-[11px] text-[var(--mu)] block truncate">
                            {group.interests.length > 0
                              ? `${group.interests.length} types`
                              : 'Any place'}
                          </i>
                        </span>
                        {checked ? (
                          <Icon
                            name="check"
                            className="absolute top-1.5 right-1.5 !w-[14px] !h-[14px] text-[var(--tx)]"
                          />
                        ) : null}
                      </label>
                    );
                  })}
                </div>

                {checkedGroups.length > 0 ? (
                  <>
                    <h2 className="text-[12px] font-medium text-[var(--mu)] mt-6 mb-2.5">
                      2. Narrow it down <span className="font-normal">(optional)</span>
                    </h2>

                    {checkedGroups.map((group) => {
                      const pickedIds = selectedInterestsByGroup[group.id];
                      const pickedCount = pickedIds ? pickedIds.size : 0;
                      const theme = resolveCategoryPinTheme(group.slug || group.name);
                      const iconName = resolveGroupIconName(group.slug || group.name);
                      return (
                        <section
                          key={group.id}
                          className="rounded-[var(--r)] border border-[var(--line)] bg-[var(--surf)] p-3.5 mb-2.5"
                        >
                          <h4
                            className="flex items-center gap-2 text-[13.5px] font-medium mb-2.5"
                            style={{ color: theme.color }}
                          >
                            <Icon name={iconName} size="sm" />
                            <span>{group.name}</span>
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
                            <p className="text-[12px] text-[var(--mu)] mt-2">
                              No interest picked. Any {group.name} place can appear, after your
                              specific picks.
                            </p>
                          ) : null}
                        </section>
                      );
                    })}
                  </>
                ) : (
                  <p className="text-[12px] text-[var(--mu)] mt-4">
                    Pick at least one group to continue.
                  </p>
                )}
              </>
            ) : null}

            {generateError ? (
              <div className="mt-3 space-y-2">
                <Note variant="err">{generateError.message}</Note>
                {generateError.action === 'step1' ? (
                  <Button variant="alt" size="sm" fullWidth={false} onClick={() => setStep(1)}>
                    Adjust start or radius
                  </Button>
                ) : generateError.action === 'login' ? (
                  <Link
                    href="/login?next=/plan"
                    className="inline-flex items-center justify-center h-[32px] px-3 rounded-[8px] bg-[var(--pri)] text-[var(--prt)] text-[13px] font-medium"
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
        )}
      </div>

      {/* Sticky Footer (.cta2) */}
      <div className="flex-none px-4 py-3 bg-[var(--surf)] border-t border-[var(--line)] space-y-2">
        <div className="text-[12px] text-[var(--mu)] tn text-center">
          {step === 1
            ? `${days} ${days === 1 ? 'day' : 'days'} · ${stopsPerDay} stops a day · ${radiusKm} km radius`
            : `Groups ${checkedGroups.length} · Interests ${totalSelectedInterests}`}
        </div>
        <div className="flex gap-2">
          {step === 2 ? (
            <Button variant="alt" fullWidth={false} onClick={() => setStep(1)}>
              Back
            </Button>
          ) : null}
          {step === 1 ? (
            <Button className="flex-1" onClick={() => setStep(2)}>
              Next: pick interests
            </Button>
          ) : (
            <Button
              className="flex-1"
              loading={generating}
              disabled={checkedGroups.length === 0 || taxonomyLoading}
              onClick={() => void handleGenerate()}
            >
              {generating ? 'Creating itinerary…' : 'Create itinerary'}
            </Button>
          )}
        </div>
      </div>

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
