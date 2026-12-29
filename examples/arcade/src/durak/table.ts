// The table is HTML: cards are buttons, and nothing has to be drawn by hand.
import type { Seat, View } from './game'

import { make } from '../shell'
import './table.css'
import { beats, fitsTable, rankOf, sortHand, suitOf, type Card } from './world'

export type Move =
  | { type: 'attack'; card: Card }
  | { type: 'beat'; card: Card; target: Card }
  | { type: 'take' | 'pass' | 'start' }

const RANKS: Record<number, string> = { 11: 'J', 12: 'Q', 13: 'K', 14: 'A' }
const SUIT: Record<string, string> = { S: '♠', C: '♣', D: '♦', H: '♥' }
// U+FE0E keeps phones from drawing the suit as an emoji.
const symbol = (suit: string) => `${SUIT[suit]}\uFE0E`

function cardFace(card: Card, tag: 'div' | 'button' = 'div') {
  const suit = suitOf(card)
  const rank = RANKS[rankOf(card)] ?? String(rankOf(card))
  const node = make(tag, `card${suit === 'D' || suit === 'H' ? ' red' : ''}`)
  node.dataset.card = card
  node.setAttribute('aria-label', `${rank} ${symbol(suit)}`)
  const corner = make('i', '', rank)
  corner.append(make('br'), symbol(suit))
  node.append(corner, make('em', '', symbol(suit)))
  if (tag === 'button') (node as HTMLButtonElement).type = 'button'
  return node
}

/** What this player may do with a card, right now. */
function targetsOf(view: View, me: string, card: Card): Card[] {
  if (view.phase !== 'play' || view.defender !== me || view.taking) return []
  return view.table
    .filter((p) => !p.defend && beats(card, p.attack, suitOf(view.trump)))
    .map((p) => p.attack)
}

function canAttack(view: View, me: string, card: Card): boolean {
  if (view.phase !== 'play' || view.defender === me) return false
  if (view.table.length === 0) return view.attacker === me
  return view.table.length < view.limit && fitsTable(card, view.table)
}

/** What to do now, and whether it is this player's turn to do it. */
function hint(view: View, me: string): [string, boolean] {
  const name = (id: string) =>
    view.seats.find((seat) => seat.id === id)?.name ?? ''
  const seat = view.seats.find((s) => s.id === me)
  if (!seat) return ['You watch, and get cards in the next game', false]
  if (seat.out) return ['No cards left: you are not the durak!', false]
  const open = view.table.some((p) => !p.defend)
  if (view.defender === me) {
    if (view.taking) return ['You take these. Others may add more', false]
    if (open) return ['Beat the card, or take it', true]
    return ['All beaten. Maybe somebody adds one more', false]
  }
  if (view.table.length === 0)
    return view.attacker === me
      ? [`Your turn: attack ${name(view.defender)} with any card`, true]
      : [`${name(view.attacker)} attacks`, false]
  if ((view.taking || !open) && !view.passed.includes(me))
    return ['Throw in a card of the same rank, or pass', true]
  return open && !view.taking
    ? [`${name(view.defender)} has to beat it`, false]
    : ['Waiting for the others', false]
}

export class Table {
  readonly #root = make('div', 'durak')
  readonly #others = make('ul', 'others')
  readonly #deck = make('div', 'deck')
  readonly #cards = make('div', 'cards')
  readonly #hint = make('p', 'hint')
  readonly #hand = make('div', 'hand')
  readonly #take = make('button', 'main', 'Take')
  readonly #pass = make('button', 'main', 'Pass')
  readonly #next = make('button', 'main', 'New cards')
  #view: View | null = null
  #me = ''
  /** The card picked to beat with, when it could beat more than one. */
  #chosen: Card | null = null
  #drawn = ''

  constructor(root: HTMLElement, send?: (move: Move) => void) {
    const actions = make('div', 'actions')
    for (const button of [this.#take, this.#pass, this.#next])
      button.type = 'button'
    actions.append(this.#take, this.#pass, this.#next)
    const felt = make('div', 'felt')
    felt.append(this.#deck, this.#cards)
    this.#root.append(this.#others, felt, this.#hint, actions, this.#hand)
    root.prepend(this.#root)
    if (!send) return

    this.#take.addEventListener('click', () => send({ type: 'take' }))
    this.#pass.addEventListener('click', () => send({ type: 'pass' }))
    this.#next.addEventListener('click', () => send({ type: 'start' }))
    this.#hand.addEventListener('click', (event) => {
      const button = (event.target as HTMLElement).closest('button')
      const card = button?.dataset.card
      if (!this.#view || !card || button.disabled) return
      if (this.#view.defender !== this.#me)
        return send({ type: 'attack', card })
      const targets = targetsOf(this.#view, this.#me, card)
      if (targets.length === 1)
        return send({ type: 'beat', card, target: targets[0]! })
      // More than one card could be beaten: now tap which.
      this.#chosen = this.#chosen === card ? null : card
      this.show(this.#view, this.#me)
    })
    this.#cards.addEventListener('click', (event) => {
      const target = (event.target as HTMLElement).closest<HTMLElement>(
        '.target',
      )?.dataset.target
      if (!this.#chosen || !target) return
      send({ type: 'beat', card: this.#chosen, target })
      this.#chosen = null
    })
  }

  show(view: View, me: string): void {
    this.#view = view
    this.#me = me
    const [text, mine] = hint(view, me)
    const over = view.phase === 'over'
    const clock = mine && view.left <= 15 ? ` · ${view.left}` : ''
    this.#hint.textContent = over ? `New cards in ${view.left}` : text + clock
    this.#hint.classList.toggle('mine', mine && !over)
    // Rebuild only when something but the clock changed, or a tap gets lost.
    const next = JSON.stringify([{ ...view, left: 0 }, this.#chosen])
    if (next === this.#drawn) return
    this.#drawn = next

    this.#others.replaceChildren(
      ...view.seats.filter((s) => s.id !== me).map((s) => this.#seat(view, s)),
    )
    this.#deck.replaceChildren(
      ...(view.deck ? [cardFace(view.trump)] : []),
      make('b', '', `${symbol(suitOf(view.trump))} is trump`),
      make('span', '', view.deck ? `${view.deck} left` : 'No more cards'),
    )
    const hand = sortHand(view.hand ?? [], suitOf(view.trump))
    const picked = this.#chosen
    if (
      picked &&
      (!hand.includes(picked) || !targetsOf(view, me, picked).length)
    )
      this.#chosen = null
    const targets = this.#chosen ? targetsOf(view, me, this.#chosen) : []
    this.#cards.replaceChildren(
      ...view.table.map(({ attack, defend }) => {
        const pair = make('div', 'pair')
        pair.append(cardFace(attack))
        if (defend) pair.append(cardFace(defend))
        else if (targets.includes(attack)) {
          pair.classList.add('target')
          pair.dataset.target = attack
        }
        return pair
      }),
    )
    this.#hand.replaceChildren(
      ...hand.map((card) => {
        const button = cardFace(card, 'button') as HTMLButtonElement
        button.disabled = !(
          canAttack(view, me, card) || targetsOf(view, me, card).length
        )
        if (card === this.#chosen) button.classList.add('chosen')
        return button
      }),
    )
    const seat = view.seats.find((s) => s.id === me)
    const open = view.table.some((p) => !p.defend)
    const playing = !over && seat && !seat.out && view.table.length > 0
    this.#take.hidden = !(
      playing &&
      view.defender === me &&
      !view.taking &&
      open
    )
    this.#pass.hidden = !(
      playing &&
      view.defender !== me &&
      (view.taking || !open) &&
      !view.passed.includes(me)
    )
    this.#next.hidden = !(over && seat)
  }

  #seat(view: View, seat: Seat) {
    const acting =
      view.phase === 'play' &&
      (view.table.length === 0
        ? view.attacker === seat.id
        : view.defender === seat.id && !view.taking)
    const item = make('li', acting ? 'turn' : '')
    const cards = make('span', 'backs')
    for (let i = 0; i < Math.min(seat.cards, 8); i++) cards.append(make('i'))
    const role = seat.out
      ? 'is out'
      : seat.id === view.defender
        ? view.taking
          ? 'takes'
          : 'defends'
        : seat.id === view.attacker
          ? 'attacks'
          : ''
    item.append(
      make('b', '', seat.name),
      cards,
      make('small', '', [seat.cards || '', role].filter(Boolean).join(' · ')),
    )
    return item
  }
}
