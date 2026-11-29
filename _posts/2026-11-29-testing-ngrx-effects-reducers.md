---
layout: post
title: "Testing NgRx Reducers and Effects Without the Store"
date: 2026-11-29
excerpt_separator: <!--more-->
cover-img: assets/images/testing-ngrx-effects-reducers.svg
linkedin-img: assets/images/testing-ngrx-effects-reducers.png
tags: angular ngrx testing unittesting
comments: true
---
{% raw %}
A test suite that boots the whole store for every reducer case looks fine until the run takes minutes and one changed selector breaks forty specs in unrelated files. I hit that wall on a reporting-heavy front end where every spec carried its own `provideStore`, its own effects and a handful of services stubbed just to keep the module graph quiet.

<!--more-->

The fix was not a cleverer harness. It was remembering what a reducer and an effect actually are. A reducer is a pure function `(state, action) => state`. An effect is a class with a `createEffect` field that maps an action stream to another stream. Neither needs a store to be exercised, and once I stopped booting one, the specs got shorter and the failures got honest.

## Test reducers as plain functions

A reducer is the cheapest thing in the application to test, and the only thing standing between the test and the function is my own habit of going through the store. Export a small typed model alongside the reducer and call it directly.

```ts
import { createAction, createReducer, on, props } from '@ngrx/store';

export interface Item {
  id: number;
  label: string;
  done: boolean;
}

export const addItem = createAction('[Items] Add', props<{ id: number; label: string }>());
export const completeItem = createAction('[Items] Complete', props<{ id: number }>());

export const itemsReducer = createReducer<Item[]>(
  [],
  on(addItem, (state, { id, label }) => [...state, { id, label, done: false }]),
  on(completeItem, (state, { id }) =>
    state.map(item => (item.id === id ? { ...item, done: true } : item)),
  ),
);
```

The spec then has no Angular TestBed at all:

```ts
import { addItem, completeItem, itemsReducer } from './items.reducer';

describe('itemsReducer', () => {
  it('adds a new item as not done', () => {
    const next = itemsReducer([], addItem({ id: 1, label: 'First' }));
    expect(next).toEqual([{ id: 1, label: 'First', done: false }]);
  });

  it('completes an item without touching the others', () => {
    const before = [
      { id: 1, label: 'First', done: false },
      { id: 2, label: 'Second', done: false },
    ];
    const next = itemsReducer(before, completeItem({ id: 2 }));
    expect(next[1].done).toBeTrue();
    // The completed item must be a new object: a reducer that flips `done` in place
    // passes every value assertion and still breaks change detection.
    expect(next[1]).not.toBe(before[1]);
    // The untouched item must be the very same object: this is what a memoised
    // selector compares, so copying it needlessly re-renders a row that never changed.
    expect(next[0]).toBe(before[0]);
  });
});
```

Those last two assertions are the ones I care about most. Testing through the store compares the whole state object and tells me only that something changed; calling the reducer lets me assert **referential identity**, which is what `OnPush` components and memoised selectors actually depend on. The `not.toBe` catches a reducer that mutates the item it was given; the `toBe` catches an over-eager `map` that rebuilds every element. Either mistake passes a value-only assertion, so a spec written the usual way reports nothing and the regression lands in production.

## Test effects as isolated streams

An effect's real input is a stream of actions and its real output is a stream of actions, so that is what the test should supply and observe. NgRx ships an `ActionsSubject` for exactly this, and `provideMockActions` wires it in place of the dispatching subject. The dependencies of the effect are ordinary services, so they can be replaced with plain objects.

```ts
import { TestBed } from '@angular/core/testing';
import { Observable, of } from 'rxjs';
import { Action, ActionsSubject } from '@ngrx/store';
import { provideMockActions } from '@ngrx/effects/testing';
import { ItemsEffects } from './items.effects';
import { ItemsApi } from './items.api';
import { addItem, completeItem } from './items.reducer';

describe('ItemsEffects', () => {
  let actions$: Observable<Action>;
  let api: jasmine.SpyObj<ItemsApi>;

  beforeEach(() => {
    api = jasmine.createSpyObj<ItemsApi>('ItemsApi', ['save']);
    TestBed.configureTestingModule({
      providers: [
        ItemsEffects,
        provideMockActions(() => actions$),
        { provide: ItemsApi, useValue: api },
      ],
    });
  });

  it('completes the item once the API confirms the save', () => {
    actions$ = new ActionsSubject();
    const effects = TestBed.inject(ItemsEffects);
    api.save.and.returnValue(of({ id: 3 }));

    const seen: Action[] = [];
    const sub = effects.completeItem$.subscribe(action => seen.push(action));
    (actions$ as ActionsSubject).next(addItem({ id: 3, label: 'Third' }));

    expect(api.save).toHaveBeenCalledOnceWith({ id: 3, label: 'Third' });
    expect(seen).toEqual([completeItem({ id: 3 })]);
    sub.unsubscribe();
  });
});
```

The effect under test is a normal `createEffect` that filters its trigger action, switches to `api.save` and maps to `completeItem`. Nothing in that spec knows about the store, the reducer, or the component that eventually reacts.

## Where this approach gets awkward

I want to be honest about the trade-offs, because the first version of this refactor overreached.

1. **Time-dependence needs a scheduler.** An effect with `debounceTime` or `delay` still needs `fakeAsync`/`tick` or a test scheduler; isolating the stream does not remove that cost, only the store's.
2. **Effects that read the store need a store.** If an effect uses `withLatestFrom(this.store.select(...))`, you cannot avoid providing state. I keep a tiny `provideState`-free provider with `provideMockStore({ initialState })` for those few specs and accept the extra setup.
3. **Mocked services stop proving wiring.** A hand-written spy confirms the effect calls the right method, not that the real service is injectable in that module. That is what an integration or end-to-end test is for, and I would rather have one of those than forty store-booted unit specs pretending to be one.
4. **Action creators are the contract.** Both sides import the action creators from the same file, so renaming an action breaks the reducer spec and the effect spec in the type checker rather than at runtime. Keep them exported and typed.

What I stopped doing was asserting on **selector output** inside reducer specs. Selectors deserve their own tests, called directly with a hand-built state; a reducer test that reads through a selector conflates two independent pure functions and makes a failure ambiguous.

## Conclusion

A store is an integration surface, not a unit, and testing everything through it trades speed for a false sense of coverage. Reducers are pure functions: call them, assert on the returned state and on referential identity. Effects are streams: feed `provideMockActions` and subscribe to the exposed effect. Reach for the real store only when the behaviour under test genuinely spans it, and keep that set of specs small. The suite gets faster, the failures get specific, and the refactor you were afraid of stops being frightening.

Happy coding!
{% endraw %}
