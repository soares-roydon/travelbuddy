'use client';

import type { Itinerary, ItineraryDraft, PlaceSummary } from '@travelbuddy/contracts';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import React, { useState } from 'react';
import { Icon } from '@/components/svg/Icon';
import {
  AzulejoTile,
  BottomSheet,
  Button,
  IconButton,
  Note,
  TextButton,
  useToast,
} from '@/components/ui';
import { api, isApiError } from '@/lib/api';
import { AddPlaceSheet } from './AddPlaceSheet';
import {
  addDaysToIsoDate,
  buildItineraryInput,
  createManualStop,
  formatApiErrorMessage,
  formatPrimaryCategory,
  normalizeStopPositions,
} from './draftStore';
import { MoveStopDaySheet } from './MoveStopDaySheet';

type EditableItinerary = Itinerary | ItineraryDraft;

export interface ItineraryEditorProps {
  mode: 'saved' | 'draft';
  itinerary: EditableItinerary;
  onUpdate: (next: EditableItinerary) => void;
  onDone: () => void;
}

/**
 * Edit mode for saved itineraries (/itineraries/[id]/edit) and unsaved drafts.
 * Supports drag-to-reorder + accessible move up/down buttons, remove, add place,
 * move stop between days, inline title editing, optimistic If-Match conflict resolution,
 * and itinerary deletion (FR-044 to FR-049, AC-010).
 */
export function ItineraryEditor({ mode, itinerary, onUpdate, onDone }: ItineraryEditorProps) {
  const router = useRouter();
  const { showToast } = useToast();

  const [activeDayNo, setActiveDayNo] = useState<number>(itinerary.days[0]?.dayNo ?? 1);
  const [titleInput, setTitleInput] = useState<string>(itinerary.title ?? '');
  const [savingTitle, setSavingTitle] = useState(false);

  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [mutating, setMutating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [inActiveTripError, setInActiveTripError] = useState(false);
  const [conflictLatest, setConflictLatest] = useState<Itinerary | null>(null);

  const [addSheetOpen, setAddSheetOpen] = useState(false);
  const [moveSheetOpen, setMoveSheetOpen] = useState(false);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const activeDay =
    itinerary.days.find((d) => d.dayNo === activeDayNo) ?? itinerary.days[0];
  const currentDayNo = activeDay?.dayNo ?? 1;

  const existingPlaceIds = new Set(
    itinerary.days.flatMap((d) => d.stops.map((s) => s.place.id)),
  );

  const commitDaysChange = async (
    nextDays: EditableItinerary['days'],
    successMsg?: string,
  ) => {
    setError(null);
    if (mode === 'draft') {
      onUpdate({
        ...itinerary,
        title: titleInput.trim() || null,
        days: nextDays,
      } as ItineraryDraft);
      if (successMsg) {
        showToast({ message: successMsg, icon: 'check', tone: 'ok' });
      }
      return;
    }

    const savedItinerary = itinerary as Itinerary;
    setMutating(true);
    try {
      const input = buildItineraryInput(
        {
          ...savedItinerary,
          days: nextDays,
        },
        titleInput,
      );
      const updated = await api.itineraries.replace(
        savedItinerary.id,
        savedItinerary.version,
        input,
      );
      onUpdate(updated);
      setTitleInput(updated.title ?? '');
      if (successMsg) {
        showToast({ message: successMsg, icon: 'check', tone: 'ok' });
      }
    } catch (err) {
      if (isApiError(err)) {
        if (err.code === 'version_conflict' && err.latest) {
          setConflictLatest(err.latest as Itinerary);
          return;
        }
        if (err.code === 'precondition_required') {
          setError('Version header was missing. Reload this itinerary and try again.');
          return;
        }
        if (err.code === 'invalid_place') {
          setError('One of the places is no longer available.');
          return;
        }
      }
      setError(formatApiErrorMessage(err, 'Could not save your changes.'));
    } finally {
      setMutating(false);
    }
  };

  const handleSaveTitle = async () => {
    const trimmed = titleInput.trim();
    if (mode === 'draft') {
      onUpdate({
        ...itinerary,
        title: trimmed.length > 0 ? trimmed : null,
      } as ItineraryDraft);
      showToast({ message: 'Title updated', icon: 'check', tone: 'ok' });
      return;
    }

    const savedItinerary = itinerary as Itinerary;
    setSavingTitle(true);
    setError(null);
    try {
      const updated = await api.itineraries.patchTitle(
        savedItinerary.id,
        trimmed.length > 0 ? trimmed : null,
      );
      onUpdate(updated);
      setTitleInput(updated.title ?? '');
      showToast({ message: 'Title updated', icon: 'check', tone: 'ok' });
    } catch (err) {
      setError(formatApiErrorMessage(err, 'Could not update title.'));
    } finally {
      setSavingTitle(false);
    }
  };

  const handleReorder = (fromIdx: number, toIdx: number) => {
    if (!activeDay || fromIdx === toIdx) return;
    if (toIdx < 0 || toIdx >= activeDay.stops.length) return;

    const reordered = [...activeDay.stops];
    const [moved] = reordered.splice(fromIdx, 1);
    if (!moved) return;
    reordered.splice(toIdx, 0, moved);

    const normalized = normalizeStopPositions(reordered);
    const nextDays = itinerary.days.map((d) =>
      d.dayNo === currentDayNo ? { ...d, stops: normalized } : d,
    );
    void commitDaysChange(nextDays);
  };

  const handleRemoveStop = (stopIndex: number) => {
    if (!activeDay) return;
    if (activeDay.stops.length <= 1) {
      setError('Each day must have at least 1 stop.');
      return;
    }

    const remaining = activeDay.stops.filter((_, idx) => idx !== stopIndex);
    const normalized = normalizeStopPositions(remaining);
    const nextDays = itinerary.days.map((d) =>
      d.dayNo === currentDayNo ? { ...d, stops: normalized } : d,
    );
    void commitDaysChange(nextDays, 'Stop removed');
  };

  const handleAddPlace = (place: PlaceSummary) => {
    if (!activeDay) return;
    if (activeDay.stops.length >= 8) {
      setError('A day can have at most 8 stops.');
      return;
    }

    const nextStop = createManualStop(place, activeDay.stops.length + 1);
    const nextStops = normalizeStopPositions([...activeDay.stops, nextStop]);
    const nextDays = itinerary.days.map((d) =>
      d.dayNo === currentDayNo ? { ...d, stops: nextStops } : d,
    );
    setAddSheetOpen(false);
    void commitDaysChange(nextDays, `Added ${place.name}`);
  };

  const handleMoveStopToDay = (stopIndex: number, targetDayNo: number) => {
    if (!activeDay || targetDayNo === currentDayNo) return;
    if (activeDay.stops.length <= 1) {
      setError('Each day must keep at least 1 stop.');
      return;
    }
    const movingStop = activeDay.stops[stopIndex];
    if (!movingStop) return;

    const targetExisting = itinerary.days.find((d) => d.dayNo === targetDayNo);
    if (targetExisting && targetExisting.stops.length >= 8) {
      setError(`Day ${targetDayNo} already has the maximum 8 stops.`);
      return;
    }

    const sourceRemaining = normalizeStopPositions(
      activeDay.stops.filter((_, idx) => idx !== stopIndex),
    );

    let nextDays = itinerary.days.map((d) => {
      if (d.dayNo === currentDayNo) {
        return { ...d, stops: sourceRemaining };
      }
      if (d.dayNo === targetDayNo) {
        return {
          ...d,
          stops: normalizeStopPositions([...d.stops, movingStop]),
        };
      }
      return d;
    });

    if (!targetExisting) {
      nextDays = [
        ...nextDays,
        {
          dayNo: targetDayNo,
          date: addDaysToIsoDate(itinerary.startDate, targetDayNo - 1),
          stops: normalizeStopPositions([movingStop]),
        },
      ];
    }

    void commitDaysChange(nextDays, `Moved stop to Day ${targetDayNo}`);
    setActiveDayNo(targetDayNo);
  };

  const handleDeleteItinerary = async () => {
    if (mode !== 'saved') return;
    const savedItinerary = itinerary as Itinerary;
    setDeleting(true);
    setError(null);
    setInActiveTripError(false);
    try {
      await api.itineraries.remove(savedItinerary.id);
      showToast({ message: 'Itinerary deleted', icon: 'trash', tone: 'info' });
      router.push('/trips');
    } catch (err) {
      if (isApiError(err) && err.code === 'itinerary_in_active_trip') {
        setInActiveTripError(true);
        setError('This itinerary is being used by an active live trip. End that trip before deleting.');
      } else {
        setError(formatApiErrorMessage(err, 'Could not delete itinerary.'));
      }
      setDeleteDialogOpen(false);
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col bg-[var(--salt)]">
      {/* Top App Bar */}
      <header className="flex items-center gap-1 px-[10px] pl-[6px] min-h-[54px] flex-none">
        <IconButton label="Back to itinerary" onClick={onDone}>
          <Icon name="back" />
        </IconButton>
        <h1 className="text-[20px] font-bold flex-1 leading-[1.1]">Edit itinerary</h1>
        <TextButton onClick={onDone}>Done</TextButton>
      </header>

      {/* Inline Title Editor */}
      <div className="px-5 pt-1 pb-2 flex items-center gap-2 flex-none">
        <input
          type="text"
          maxLength={80}
          value={titleInput}
          onChange={(e) => setTitleInput(e.target.value)}
          placeholder="Itinerary title"
          aria-label="Itinerary title"
          className="flex-1 min-w-0 h-[44px] rounded-[12px] border-[1.5px] border-[var(--line)] bg-white px-3 text-[15px] font-semibold focus:outline-none focus:border-[var(--azul)]"
        />
        <Button
          variant="alt"
          size="sm"
          fullWidth={false}
          loading={savingTitle}
          disabled={(itinerary.title ?? '') === titleInput.trim()}
          onClick={() => void handleSaveTitle()}
        >
          Rename
        </Button>
      </div>

      {/* Day Tabs */}
      <div className="flex gap-2 px-5 mt-2 mb-1 flex-none overflow-x-auto no-scrollbar" role="tablist" aria-label="Edit itinerary days">
        {itinerary.days.map((day) => {
          const on = day.dayNo === currentDayNo;
          return (
            <button
              key={day.dayNo}
              type="button"
              role="tab"
              aria-selected={on}
              onClick={() => setActiveDayNo(day.dayNo)}
              className={`flex-1 min-w-[96px] py-[9px] px-3 rounded-[14px] text-left transition-colors ${
                on
                  ? 'bg-[var(--azul)] text-white'
                  : 'bg-white text-[var(--ink)] shadow-[inset_0_0_0_1.5px_var(--line)]'
              }`}
            >
              <div className="font-[family-name:var(--f-d)] text-[14px] font-bold">
                Day {day.dayNo}
              </div>
              <small
                className={`block text-[12px] font-medium mt-[1px] ${
                  on ? 'text-[var(--azul-m)]' : 'text-[var(--ink2)]'
                }`}
              >
                {day.stops.length} {day.stops.length === 1 ? 'stop' : 'stops'}
              </small>
            </button>
          );
        })}
      </div>

      <p className="text-[12px] text-[var(--ink2)] px-5 pt-2 pb-1.5 flex-none">
        Hold the handle and drag to reorder, or use the move buttons.
      </p>

      <div className="flex-1 min-h-0 overflow-y-auto no-scrollbar pb-8">
        {error ? (
          <div className="px-5 mb-3 space-y-2">
            <Note variant="err">{error}</Note>
            {inActiveTripError ? (
              <Link
                href="/trips"
                className="inline-flex items-center justify-center h-[36px] px-3 rounded-[10px] bg-[var(--azul)] text-white text-[13px] font-bold"
              >
                Go to Trips
              </Link>
            ) : null}
          </div>
        ) : null}

        {activeDay ? (
          <div className="divide-y divide-[var(--line)]">
            {activeDay.stops.map((stop, idx) => {
              const isDragging = dragIndex === idx;
              return (
                <div
                  key={`${stop.place.id}-${idx}`}
                  draggable={!mutating}
                  onDragStart={() => setDragIndex(idx)}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={() => {
                    if (dragIndex !== null) {
                      handleReorder(dragIndex, idx);
                      setDragIndex(null);
                    }
                  }}
                  onDragEnd={() => setDragIndex(null)}
                  className={`grid grid-cols-[36px_32px_1fr_auto] gap-1.5 items-center py-2.5 pr-2 pl-2 bg-white transition-transform ${
                    isDragging
                      ? 'shadow-[0_14px_28px_-8px_rgba(16,32,80,0.45)] -rotate-[1.2deg] scale-[1.02] rounded-[14px] relative z-[3]'
                      : ''
                  }`}
                >
                  <span
                    className="w-[32px] h-[44px] grid place-items-center text-[var(--ink3)] cursor-grab"
                    aria-hidden="true"
                  >
                    <Icon name="grip" />
                  </span>

                  <AzulejoTile position={stop.position} />

                  <div className="min-w-0 pl-1.5">
                    <div className="font-[family-name:var(--f-d)] text-[15.5px] font-bold leading-[1.2] truncate">
                      {stop.place.name}
                    </div>
                    <div className="text-[12px] text-[var(--ink2)] truncate">
                      {formatPrimaryCategory(stop.place)}
                      {stop.plannedMinutes ? ` · ${stop.plannedMinutes} min` : ''}
                    </div>
                  </div>

                  <div className="flex items-center">
                    <button
                      type="button"
                      aria-label={`Move ${stop.place.name} up`}
                      disabled={mutating || idx === 0}
                      onClick={() => handleReorder(idx, idx - 1)}
                      className="w-8 h-9 grid place-items-center text-[var(--ink2)] disabled:opacity-30 rounded-lg hover:bg-[var(--salt)]"
                    >
                      <Icon name="down" size="xs" className="rotate-180" />
                    </button>
                    <button
                      type="button"
                      aria-label={`Move ${stop.place.name} down`}
                      disabled={mutating || idx === activeDay.stops.length - 1}
                      onClick={() => handleReorder(idx, idx + 1)}
                      className="w-8 h-9 grid place-items-center text-[var(--ink2)] disabled:opacity-30 rounded-lg hover:bg-[var(--salt)]"
                    >
                      <Icon name="down" size="xs" />
                    </button>
                    <button
                      type="button"
                      aria-label={`Remove ${stop.place.name}`}
                      disabled={mutating}
                      onClick={() => handleRemoveStop(idx)}
                      className="w-[40px] h-[40px] grid place-items-center text-[var(--lat)] rounded-xl hover:bg-[var(--lat-t)]/50 disabled:opacity-40"
                    >
                      <Icon name="minus" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        ) : null}

        <button
          type="button"
          disabled={mutating || (activeDay?.stops.length ?? 0) >= 8}
          onClick={() => setAddSheetOpen(true)}
          className="w-[calc(100%-40px)] flex items-center justify-center gap-2 h-[56px] mx-5 my-[14px] rounded-[14px] border-[1.5px] border-dashed border-[var(--azul-m)] text-[var(--azul)] font-bold text-[14.5px] disabled:opacity-50"
        >
          <Icon name="plus" size="sm" />
          Add a place to Day {currentDayNo}
        </button>

        <Note variant="ok" className="mx-5 mb-4">
          {mutating
            ? 'Updating route and travel times…'
            : 'Route and times update after each change.'}
        </Note>

        <div className="bg-white divide-y divide-[var(--line)]">
          <button
            type="button"
            disabled={mutating}
            onClick={() => setMoveSheetOpen(true)}
            className="w-full flex items-center justify-between px-5 py-[14px] text-[15px] text-left hover:bg-[var(--salt)]"
          >
            <span className="flex items-center gap-3">
              <Icon name="swap" size="sm" className="text-[var(--ink3)]" />
              <span>Move a stop to another day</span>
            </span>
            <Icon name="next" size="sm" className="text-[var(--ink3)]" />
          </button>

          {mode === 'saved' ? (
            <button
              type="button"
              disabled={mutating}
              onClick={() => setDeleteDialogOpen(true)}
              className="w-full flex items-center justify-between px-5 py-[14px] text-[15px] text-[var(--lat)] text-left hover:bg-[var(--lat-t)]/30"
            >
              <span className="flex items-center gap-3">
                <Icon name="trash" size="sm" />
                <span>Delete itinerary</span>
              </span>
            </button>
          ) : null}
        </div>
      </div>

      <AddPlaceSheet
        open={addSheetOpen}
        dayNo={currentDayNo}
        start={itinerary.start}
        radiusM={itinerary.radiusM}
        existingPlaceIds={existingPlaceIds}
        onClose={() => setAddSheetOpen(false)}
        onSelectPlace={handleAddPlace}
      />

      <MoveStopDaySheet
        open={moveSheetOpen}
        days={itinerary.days}
        activeDayNo={currentDayNo}
        onClose={() => setMoveSheetOpen(false)}
        onMoveStop={handleMoveStopToDay}
      />

      {/* 409 version_conflict Resolution Sheet */}
      <BottomSheet
        open={conflictLatest !== null}
        onClose={() => setConflictLatest(null)}
        mode="modal"
        ariaLabel="Itinerary version conflict"
        header={<h2 className="text-[20px] font-bold">Itinerary updated elsewhere</h2>}
      >
        <div className="space-y-4 pb-2">
          <Note variant="warn">
            Your copy was out of date (version conflict). Reload the latest version before making
            more changes.
          </Note>
          <div className="flex gap-2.5">
            <Button variant="alt" onClick={() => setConflictLatest(null)}>
              Cancel
            </Button>
            <Button
              onClick={() => {
                if (conflictLatest) {
                  onUpdate(conflictLatest);
                  setTitleInput(conflictLatest.title ?? '');
                }
                setConflictLatest(null);
              }}
            >
              Load latest version
            </Button>
          </div>
        </div>
      </BottomSheet>

      {/* Delete Confirmation Sheet */}
      <BottomSheet
        open={deleteDialogOpen}
        onClose={() => setDeleteDialogOpen(false)}
        mode="modal"
        ariaLabel="Confirm delete itinerary"
        header={<h2 className="text-[20px] font-bold">Delete itinerary?</h2>}
      >
        <div className="space-y-4 pb-2">
          <p className="text-[14.5px] text-[var(--ink2)]">
            This permanently deletes <b>{itinerary.title || 'this itinerary'}</b> and its saved
            stops.
          </p>
          <div className="flex gap-2.5">
            <Button variant="alt" onClick={() => setDeleteDialogOpen(false)}>
              Keep itinerary
            </Button>
            <Button
              variant="danger"
              loading={deleting}
              onClick={() => void handleDeleteItinerary()}
            >
              Delete
            </Button>
          </div>
        </div>
      </BottomSheet>
    </div>
  );
}
