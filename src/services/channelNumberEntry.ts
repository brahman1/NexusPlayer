/** Digits typed on the remote wait this long for the next one before the channel opens. */
export const CHANNEL_NUMBER_SETTLE_MS = 1_500;

/**
 * A channel number typed on the remote, like a TV: complete once it has as many digits as the last
 * channel's number (no channel could start with what was typed), otherwise after a short pause.
 * A leading zero is dropped; nothing is typed past the number of channels.
 */
export function typeChannelDigit(typed: string, digit: string, total: number): { typed: string; complete: boolean } {
  if (!/^\d$/.test(digit) || total < 1) return { typed, complete: false };
  const next = `${typed}${digit}`.replace(/^0+/, '');
  if (!next) return { typed: '', complete: false };
  // Past the last channel: the digit starts a new number.
  if (Number(next) > total) return typed ? typeChannelDigit('', digit, total) : { typed: '', complete: false };
  return { typed: next, complete: next.length >= String(total).length || Number(next) * 10 > total };
}
