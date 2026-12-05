import { typeChannelDigit } from '../services/channelNumberEntry';

const type = (digits: string, total: number) => [...digits].reduce((state, digit) => typeChannelDigit(state.typed, digit, total), { typed: '', complete: false });

test('waits while a longer number is still possible', () => {
  expect(type('1', 114)).toEqual({ typed: '1', complete: false });
  expect(type('11', 114)).toEqual({ typed: '11', complete: false });
});

test('opens as soon as no other channel could start with the digits', () => {
  expect(type('12', 114)).toEqual({ typed: '12', complete: true });
  expect(type('114', 114)).toEqual({ typed: '114', complete: true });
  expect(type('7', 9)).toEqual({ typed: '7', complete: true });
});

test('a digit past the last channel starts a new number', () => {
  expect(type('115', 114)).toEqual({ typed: '5', complete: false });
  expect(type('9', 5)).toEqual({ typed: '', complete: false });
});

test('ignores leading zeros', () => {
  expect(type('0', 114)).toEqual({ typed: '', complete: false });
  expect(type('05', 114)).toEqual({ typed: '5', complete: false });
});
