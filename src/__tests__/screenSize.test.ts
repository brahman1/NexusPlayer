import { screenSizeOf, windowClassOf } from '../theme/screen';

describe('screen size classes', () => {
  it('names phones, small tablets and large screens on one scale', () => {
    expect(windowClassOf(390)).toBe('compact');
    expect(windowClassOf(600)).toBe('medium');
    expect(windowClassOf(899)).toBe('medium');
    expect(windowClassOf(900)).toBe('expanded');
    expect(windowClassOf(500, true)).toBe('expanded');
  });

  it('describes a small phone, a phone on its side and a tablet', () => {
    expect(screenSizeOf(375, 812, false)).toMatchObject({ compact: true, narrow: true, landscape: false, shortHeight: false, gutter: 16 });
    expect(screenSizeOf(430, 932, false)).toMatchObject({ compact: true, narrow: false });
    expect(screenSizeOf(844, 390, false)).toMatchObject({ windowClass: 'medium', compact: false, landscape: true, shortHeight: true, gutter: 28 });
    expect(screenSizeOf(1024, 768, false)).toMatchObject({ windowClass: 'expanded', shortHeight: false, gutter: 32 });
  });

  it('never treats a TV as a phone', () => {
    expect(screenSizeOf(960, 540, true)).toMatchObject({ windowClass: 'expanded', compact: false, narrow: false, shortHeight: false, gutter: 32 });
  });
});
