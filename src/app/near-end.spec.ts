import { ChangeDetectionStrategy, Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { NearEnd } from './near-end';
import { at } from '../testing/at';

/** A list 1,000 pixels tall in a box of 200, which counts how often its view is checked. */
@Component({
  imports: [NearEnd],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<div class="list" (cetpNearEnd)="reached.push($event)">{{ checked() }}</div>`,
})
class ScrolledList {
  readonly reached: Event[] = [];
  checks = 0;
  checked(): number {
    return ++this.checks;
  }
}

describe('NearEnd', () => {
  async function scrolledList() {
    const fixture = TestBed.createComponent(ScrolledList);
    fixture.autoDetectChanges();
    await fixture.whenStable();
    const list = fixture.nativeElement.querySelector('.list') as HTMLElement;
    Object.defineProperty(list, 'scrollHeight', { value: 1000, configurable: true });
    Object.defineProperty(list, 'clientHeight', { value: 200, configurable: true });
    const scroll = async (top: number) => {
      Object.defineProperty(list, 'scrollTop', { value: top, configurable: true });
      list.dispatchEvent(new Event('scroll'));
      await fixture.whenStable();
    };
    return { fixture, scroll };
  }

  it('passes on only a scroll that leaves less than a screenful below it', async () => {
    const { fixture, scroll } = await scrolledList();
    await scroll(100);
    await scroll(600);
    expect(fixture.componentInstance.reached).toEqual([]);
    await scroll(601);
    expect(fixture.componentInstance.reached).toHaveLength(1);
    expect(at(fixture.componentInstance.reached, 0).type).toBe('scroll');
  });

  it('checks no view for a scroll away from the end', async () => {
    const { fixture, scroll } = await scrolledList();
    const before = fixture.componentInstance.checks;
    await scroll(100);
    await scroll(300);
    expect(fixture.componentInstance.checks).toBe(before);
    await scroll(700);
    expect(fixture.componentInstance.checks).toBeGreaterThan(before);
  });

  it('stops listening when its list is destroyed', async () => {
    const { fixture, scroll } = await scrolledList();
    const reached = fixture.componentInstance.reached;
    fixture.destroy();
    await scroll(700);
    expect(reached).toEqual([]);
  });
});
