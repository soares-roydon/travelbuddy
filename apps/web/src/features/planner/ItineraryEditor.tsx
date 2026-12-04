'use client';

import type { Itinerary, ItineraryDraft, PlaceSummary } from '@travelbuddy/contracts';
import React, { useEffect, useState } from 'react';
import { Icon } from '@/components/svg/Icon';
import {
  AzulejoTile,
  BottomSheet,
  Button,
  IconButton,
  Note,
  useToast,
} from '@/components/ui';
import { api, isApiError } from '@/lib/api';
import { AddPlaceSheet } from './AddPlaceSheet';
import {
  buildItineraryInput,
  createManualStop,
  formatApiErrorMessage,
  formatPrimaryCategory,
  normalizeStopPositions,
} from './draftStore';

type EditableItinerary = Itinerary | ItineraryDraft;

export interface ItineraryEditorProps {
  mode: 'saved' | 'draft';
  itinerary: EditableItinerary;
  onUpdate: (next: EditableItinerary) => void;
  onDone: () => void;
}

/**
 * Edit mode for saved itineraries (/itineraries/[id]/edit) and unsaved drafts.
 * Stages reorder, add, remove, and title changes locally until the user confirms Save changes,
 * matching docs/designs/travelbuddy-redesign.html. Deletion lives in the Trips hub card menu.
 */
export function ItineraryEditor({ mode, itinerary, onUpdate, onDone }: ItineraryEditorProps) {
  const { showToast } = useToast();

  const [activeDayNo, setActiveDayNo] = useState<number>(itinerary.days[0]?.dayNo ?? 1);
  const [titleInput, setTitleInput] = useState<string>(itinerary.title ?? '');
  const [draftDays, setDraftDays] = useState<EditableItinerary['days']>(itinerary.days);

  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conflictLatest, setConflictLatest] = useState<Itinerary | null>(null);
  const [addSheetOpen, setAddSheetOpen] = useState(false);

  const itineraryVersion = 'version' in itinerary ? itinerary.version : undefined;

  useEffect(() => {
    setTitleInput(itinerary.title ?? '');
    setDraftDays(itinerary.days);
  }, [itinerary.title, itinerary.days, itineraryVersion]);

  const activeDay = draftDays.find((d) => d.dayNo === activeDayNo) ?? draftDays[0];
  const currentDayNo = activeDay?.dayNo ?? 1;

  const existingPlaceIds = new Set(
    draftDays.flatMap((d) => d.stops.map((s) => s.place.id)),
  );

  const handleReorder = (fromIdx: number, toIdx: number) => {
    if (!activeDay || fromIdx === toIdx) return;
    if (toIdx < 0 || toIdx >= activeDay.stops.length) return;

    setError(null);
    const reordered = [...activeDay.stops];
    const [moved] = reordered.splice(fromIdx, 1);
    if (!moved) return;
    reordered.splice(toIdx, 0, moved);

    const normalized = normalizeStopPositions(reordered);
    setDraftDays((prev) =>
      prev.map((d) => (d.dayNo === currentDayNo ? { ...d, stops: normalized } : d)),
    );
  };

  const handleRemoveStop = (stopIndex: number) => {
    if (!activeDay) return;
    if (activeDay.stops.length <= 1) {
      setError('Each day must have at least 1 stop.');
      return;
    }

    setError(null);
    const remaining = activeDay.stops.filter((_, idx) => idx !== stopIndex);
    const normalized = normalizeStopPositions(remaining);
    setDraftDays((prev) =>
      prev.map((d) => (d.dayNo === currentDayNo ? { ...d, stops: normalized } : d)),
    );
  };

  const handleAddPlace = (place: PlaceSummary) => {
    if (!activeDay) return;
    if (activeDay.stops.length >= 8) {
      setError('A day can have at most 8 stops.');
      return;
    }

    setError(null);
    const nextStop = createManualStop(place, activeDay.stops.length + 1);
    const nextStops = normalizeStopPositions([...activeDay.stops, nextStop]);
    setDraftDays((prev) =>
      prev.map((d) => (d.dayNo === currentDayNo ? { ...d, stops: nextStops } : d)),
    );
    setAddSheetOpen(false);
  };

  const handleSaveChanges = async () => {
    setError(null);

    if (mode === 'draft') {
      const trimmedTitle = titleInput.trim();
      onUpdate({
        ...itinerary,
        title: trimmedTitle.length > 0 ? trimmedTitle : null,
        days: draftDays,
      } as ItineraryDraft);
      showToast({ message: 'Changes updated', icon: 'check', tone: 'ok' });
      onDone();
      return;
    }

    const savedItinerary = itinerary as Itinerary;
    setSaving(true);
    try {
      const input = buildItineraryInput(
        {
          ...savedItinerary,
          days: draftDays,
        },
        titleInput,
      );
      const updated = await api.itineraries.replace(
        savedItinerary.id,
        savedItinerary.version,
        input,
      );
      onUpdate(updated);
      showToast({ message: 'Itinerary updated', icon: 'check', tone: 'ok' });
      onDone();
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
      setSaving(false);
    }
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col bg-[var(--bg)]">
      {/* Top App Bar */}
      <header className="flex items-center gap-2 px-3 py-1 min-h-[54px] flex-none border-b border-[var(--line)] bg-[var(--surf)]">
        <IconButton label="Cancel editing" onClick={onDone}>
          <Icon name="back" size="sm" />
        </IconButton>
        <h1 className="text-[17px] font-bold flex-1 leading-[1.2] text-[var(--tx)]">
          Edit itinerary
        </h1>
      </header>

      {/* Inline Title Input */}
      <div className="px-4 pt-3.5 pb-2 flex-none">
        <label className="block">
          <span className="block text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--mu)] mb-1">
            Title
          </span>
          <input
            type="text"
            maxLength={80}
            value={titleInput}
            onChange={(e) => setTitleInput(e.target.value)}
            placeholder="Itinerary title"
            aria-label="Itinerary title"
            className="w-full h-[42px] rounded-[10px] border border-[var(--line)] bg-[var(--surf)] px-3.5 text-[14px] font-medium text-[var(--tx)] focus:outline-none focus:border-[var(--pri)]"
          />
        </label>
      </div>

      {/* Day Tabs */}
      <div
        className="flex gap-2 px-4 mt-1 mb-1 flex-none overflow-x-auto no-scrollbar"
        role="tablist"
        aria-label="Edit itinerary days"
      >
        {draftDays.map((day) => {
          const on = day.dayNo === currentDayNo;
          return (
            <button
              key={day.dayNo}
              type="button"
              role="tab"
              aria-selected={on}
              onClick={() => setActiveDayNo(day.dayNo)}
              className={`flex-1 min-w-[92px] py-2 px-3 rounded-[10px] text-left border transition-colors ${
                on
                  ? 'bg-[var(--pri)] text-[var(--prt)] border-[var(--pri)]'
                  : 'bg-[var(--surf)] text-[var(--tx)] border-[var(--line)]'
              }`}
            >
              <div className="text-[13px] font-semibold">Day {day.dayNo}</div>
              <small
                className={`block text-[11px] mt-[1px] ${
                  on ? 'opacity-80' : 'text-[var(--mu)]'
                }`}
              >
                {day.stops.length} {day.stops.length === 1 ? 'stop' : 'stops'}
              </small>
            </button>
          );
        })}
      </div>

      <p className="text-[12px] text-[var(--mu)] px-4 pt-2 pb-1.5 flex-none">
        Drag handles or use arrows to reorder Day {currentDayNo} stops.
      </p>

      <div className="flex-1 min-h-0 overflow-y-auto no-scrollbar pb-6 px-4">
        {error ? (
          <div className="mb-3">
            <Note variant="err">{error}</Note>
          </div>
        ) : null}

        {activeDay ? (
          <div className="rounded-[var(--r)] border border-[var(--line)] bg-[var(--surf)] divide-y divide-[var(--line)] overflow-hidden">
            {activeDay.stops.map((stop, idx) => {
              const isDragging = dragIndex === idx;
              return (
                <div
                  key={`${stop.place.id}-${idx}`}
                  draggable={!saving}
                  onDragStart={() => setDragIndex(idx)}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={() => {
                    if (dragIndex !== null) {
                      handleReorder(dragIndex, idx);
                      setDragIndex(null);
                    }
                  }}
                  onDragEnd={() => setDragIndex(null)}
                  className={`grid grid-cols-[32px_30px_1fr_auto] gap-1.5 items-center py-2.5 pr-2 pl-2 bg-[var(--surf)] transition-transform ${
                    isDragging
                      ? 'shadow-lg scale-[1.01] relative z-[3]'
                      : ''
                  }`}
                >
                  <span
                    className="w-[30px] h-[38px] grid place-items-center text-[var(--mu)] cursor-grab"
                    aria-hidden="true"
                  >
                    <Icon name="grip" size="sm" />
                  </span>

                  <AzulejoTile position={stop.position} />

                  <div className="min-w-0 pl-1.5">
                    <div className="text-[14px] font-semibold leading-[1.3] text-[var(--tx)] truncate">
                      {stop.place.name}
                    </div>
                    <div className="text-[12px] text-[var(--mu)] truncate">
                      {formatPrimaryCategory(stop.place)}
                      {stop.plannedMinutes ? ` · ${stop.plannedMinutes} min` : ''}
                    </div>
                  </div>

                  <div className="flex items-center">
                    <button
                      type="button"
                      aria-label={`Move ${stop.place.name} up`}
                      disabled={saving || idx === 0}
                      onClick={() => handleReorder(idx, idx - 1)}
                      className="w-7 h-8 grid place-items-center text-[var(--mu)] disabled:opacity-30 rounded-lg hover:bg-[var(--sub)]"
                    >
                      <Icon name="up" size="xs" />
                    </button>
                    <button
                      type="button"
                      aria-label={`Move ${stop.place.name} down`}
                      disabled={saving || idx === activeDay.stops.length - 1}
                      onClick={() => handleReorder(idx, idx + 1)}
                      className="w-7 h-8 grid place-items-center text-[var(--mu)] disabled:opacity-30 rounded-lg hover:bg-[var(--sub)]"
                    >
                      <Icon name="down" size="xs" />
                    </button>
                    <button
                      type="button"
                      aria-label={`Remove ${stop.place.name}`}
                      disabled={saving}
                      onClick={() => handleRemoveStop(idx)}
                      className="w-[34px] h-[34px] grid place-items-center text-[var(--bad)] rounded-lg hover:bg-[var(--bad-t)] disabled:opacity-40"
                    >
                      <Icon name="minus" size="sm" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        ) : null}

        <button
          type="button"
          disabled={saving || (activeDay?.stops.length ?? 0) >= 8}
          onClick={() => setAddSheetOpen(true)}
          className="w-full flex items-center justify-center gap-2 h-[44px] my-3.5 rounded-[12px] border border-dashed border-[var(--line)] bg-[var(--surf)] text-[var(--pri)] font-semibold text-[13px] hover:bg-[var(--sub)] disabled:opacity-40"
        >
          <Icon name="plus" size="sm" />
          Add a place to Day {currentDayNo}
        </button>

        <Note variant="info">
          Route geometry and road travel times recalculate automatically when you save.
        </Note>
      </div>

      {/* Deferred Cancel / Save Footer */}
      <footer className="flex-none px-4 pt-3 pb-[max(14px,env(safe-area-inset-bottom))] bg-[var(--surf)] border-t border-[var(--line)] flex gap-2.5">
        <Button variant="alt" disabled={saving} onClick={onDone}>
          Cancel
        </Button>
        <Button loading={saving} onClick={() => void handleSaveChanges()}>
          {saving ? 'Saving…' : 'Save changes'}
        </Button>
      </footer>

      <AddPlaceSheet
        open={addSheetOpen}
        dayNo={currentDayNo}
        start={itinerary.start}
        radiusM={itinerary.radiusM}
        existingPlaceIds={existingPlaceIds}
        onClose={() => setAddSheetOpen(false)}
        onSelectPlace={handleAddPlace}
      />

      {/* 409 version_conflict Resolution Sheet */}
      <BottomSheet
        open={conflictLatest !== null}
        onClose={() => setConflictLatest(null)}
        mode="modal"
        ariaLabel="Itinerary version conflict"
        header={<h2 className="text-[17px] font-semibold text-[var(--tx)]">Itinerary updated elsewhere</h2>}
      >
        <div className="space-y-4 pb-2">
          <Note variant="warn">
            Your copy was out of date (version conflict). Reload the latest version before making
            more changes.
          </Note>
          <div className="flex gap-2">
            <Button variant="alt" onClick={() => setConflictLatest(null)}>
              Cancel
            </Button>
            <Button
              onClick={() => {
                if (conflictLatest) {
                  onUpdate(conflictLatest);
                  setTitleInput(conflictLatest.title ?? '');
                  setDraftDays(conflictLatest.days);
                }
                setConflictLatest(null);
              }}
            >
              Load latest version
            </Button>
          </div>
        </div>
      </BottomSheet>
    </div>
  );
}
