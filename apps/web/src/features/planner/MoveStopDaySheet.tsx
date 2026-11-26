'use client';

import type { Itinerary, ItineraryDraft } from '@travelbuddy/contracts';
import React, { useEffect, useState } from 'react';
import { Icon } from '@/components/svg/Icon';
import { AzulejoTile, BottomSheet, Button, IconButton, Note } from '@/components/ui';

type EditableDay = Itinerary['days'][number] | ItineraryDraft['days'][number];

export interface MoveStopDaySheetProps {
  open: boolean;
  days: EditableDay[];
  activeDayNo: number;
  onClose: () => void;
  onMoveStop: (stopIndex: number, targetDayNo: number) => void;
}

/**
 * Modal sheet to move a stop from the active day to another day (FR-048).
 * Enforces DayInputSchema constraints: 1..8 stops per day and max 14 days.
 */
export function MoveStopDaySheet({
  open,
  days,
  activeDayNo,
  onClose,
  onMoveStop,
}: MoveStopDaySheetProps) {
  const activeDay = days.find((d) => d.dayNo === activeDayNo) ?? days[0];
  const [selectedStopIndex, setSelectedStopIndex] = useState(0);
  const [targetDayNo, setTargetDayNo] = useState<number>(activeDayNo);

  useEffect(() => {
    if (!open) return;
    setSelectedStopIndex(0);
    const otherDay = days.find((d) => d.dayNo !== activeDayNo && d.stops.length < 8);
    if (otherDay) {
      setTargetDayNo(otherDay.dayNo);
    } else if (days.length < 14) {
      setTargetDayNo(days.length + 1);
    } else {
      setTargetDayNo(activeDayNo);
    }
  }, [open, days, activeDayNo]);

  if (!activeDay) return null;

  const sourceHasOnlyOneStop = activeDay.stops.length <= 1;
  const targetDayObj = days.find((d) => d.dayNo === targetDayNo);
  const targetIsFull = (targetDayObj?.stops.length ?? 0) >= 8;
  const canMove =
    !sourceHasOnlyOneStop &&
    targetDayNo !== activeDay.dayNo &&
    !targetIsFull &&
    targetDayNo >= 1 &&
    targetDayNo <= 14;

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      mode="modal"
      ariaLabel="Move a stop to another day"
      header={
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-[20px] font-bold leading-tight">Move stop to another day</h2>
          <IconButton label="Close move stop" onClick={onClose}>
            <Icon name="x" size="sm" />
          </IconButton>
        </div>
      }
    >
      <div className="space-y-4 pb-3">
        {sourceHasOnlyOneStop ? (
          <Note variant="warn">
            Day {activeDay.dayNo} has only 1 stop. Add another stop before moving one out, since
            every day must have at least 1 stop.
          </Note>
        ) : (
          <>
            <div>
              <div className="text-[13px] font-semibold text-[var(--ink2)] mb-2">
                1. Pick stop from Day {activeDay.dayNo}
              </div>
              <div className="space-y-2">
                {activeDay.stops.map((stop, idx) => {
                  const selected = idx === selectedStopIndex;
                  return (
                    <button
                      key={`${stop.place.id}-${idx}`}
                      type="button"
                      onClick={() => setSelectedStopIndex(idx)}
                      className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-[14px] text-left transition-colors ${
                        selected
                          ? 'bg-[var(--azul-t)] shadow-[inset_0_0_0_2px_var(--azul)]'
                          : 'bg-white shadow-[inset_0_0_0_1.5px_var(--line)]'
                      }`}
                    >
                      <AzulejoTile position={stop.position} size="sm" />
                      <span className="font-bold text-[15px] flex-1 truncate">
                        {stop.place.name}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <div className="text-[13px] font-semibold text-[var(--ink2)] mb-2">
                2. Move to which day?
              </div>
              <div className="flex flex-wrap gap-2">
                {days
                  .filter((d) => d.dayNo !== activeDay.dayNo)
                  .map((day) => {
                    const full = day.stops.length >= 8;
                    const selected = targetDayNo === day.dayNo;
                    return (
                      <button
                        key={day.dayNo}
                        type="button"
                        disabled={full}
                        onClick={() => setTargetDayNo(day.dayNo)}
                        className={`px-3.5 py-2 rounded-[14px] text-left transition-colors disabled:opacity-50 ${
                          selected
                            ? 'bg-[var(--azul)] text-white'
                            : 'bg-white text-[var(--ink)] shadow-[inset_0_0_0_1.5px_var(--line)]'
                        }`}
                      >
                        <div className="text-[14px] font-bold">Day {day.dayNo}</div>
                        <div
                          className={`text-[11.5px] ${
                            selected ? 'text-[var(--azul-m)]' : 'text-[var(--ink2)]'
                          }`}
                        >
                          {day.stops.length}/8 stops
                        </div>
                      </button>
                    );
                  })}

                {days.length < 14 ? (
                  <button
                    type="button"
                    onClick={() => setTargetDayNo(days.length + 1)}
                    className={`px-3.5 py-2 rounded-[14px] text-left transition-colors ${
                      targetDayNo === days.length + 1
                        ? 'bg-[var(--azul)] text-white'
                        : 'bg-white text-[var(--azul)] shadow-[inset_0_0_0_1.5px_var(--azul-m)]'
                    }`}
                  >
                    <div className="text-[14px] font-bold">+ Day {days.length + 1}</div>
                    <div
                      className={`text-[11.5px] ${
                        targetDayNo === days.length + 1
                          ? 'text-[var(--azul-m)]'
                          : 'text-[var(--ink2)]'
                      }`}
                    >
                      New day
                    </div>
                  </button>
                ) : null}
              </div>
            </div>
          </>
        )}

        <Button
          disabled={!canMove}
          onClick={() => {
            onMoveStop(selectedStopIndex, targetDayNo);
            onClose();
          }}
        >
          Move stop to Day {targetDayNo}
        </Button>
      </div>
    </BottomSheet>
  );
}
