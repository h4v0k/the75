// Toolbox → Ocelot Pride calculator: how many tokens you have after your end step.
// Pure functions, no DOM, so they're unit tested in tests/unit.mjs.
//
// Ocelot Pride (MH3): "At the beginning of your end step, if you gained life this turn, create a 1/1 white Cat
// creature token. Then if you have the city's blessing, for each token you control that entered the battlefield this
// turn, create a token that's a copy of it." It also has ascend.
//
// How each trigger resolves:
//  - Every Pride triggers at once, so the triggers resolve one after another. Each one sees the tokens the earlier
//    ones made, because those entered this turn too. With the city's blessing, each trigger doubles everything that
//    entered this turn, after adding its Cat.
//  - Ascend: the Cat counts toward your ten permanents. If it's the tenth, you get the city's blessing before the
//    "if you have the city's blessing" check (official ruling), so a trigger can both reach ten and copy.
//  - Token doublers (Doubling Season, Parallel Lives, Anointed Procession, Mondrak) apply to every creation: the Cat
//    and each copy. Each doubler multiplies by two.

export type TokenKind = { name: string; count: number };
export type OcelotInput = {
  prides: number;
  gainedLife: boolean;
  /** Already have the city's blessing (from an earlier turn, or another ascend card). */
  blessing: boolean;
  /** Permanents you control as the end step begins, tokens included. */
  permanents: number;
  /** Tokens that entered this turn and are still on the battlefield, by kind (a Treasure already sacrificed isn't copied). */
  tokens: TokenKind[];
  doublers: number;
};
export type OcelotStep = { trigger: number; cats: number; gotBlessing: boolean; copied: boolean; madeThisStep: number; enteredThisTurn: number; permanents: number };
export type OcelotResult = { steps: OcelotStep[]; tokens: TokenKind[]; made: number; enteredThisTurn: number; permanents: number; blessing: boolean; capped: boolean };

/** Past this many tokens, numbers stop being useful at a table; we still show them, but flag it. */
export const BIG = 1e6;

export function ocelot(inp: OcelotInput): OcelotResult {
  const mult = 2 ** Math.max(0, Math.min(10, Math.floor(inp.doublers)));
  const kinds = new Map<string, number>();
  for (const t of inp.tokens) if (t.count > 0) kinds.set(t.name, (kinds.get(t.name) || 0) + Math.floor(t.count));
  let entered = [...kinds.values()].reduce((a, b) => a + b, 0);
  let perms = Math.max(entered, Math.floor(inp.permanents));
  let blessing = inp.blessing;
  const steps: OcelotStep[] = [];
  let made = 0;
  const prides = Math.max(0, Math.min(20, Math.floor(inp.prides)));
  if (inp.gainedLife) {
    for (let i = 1; i <= prides; i++) {
      const cats = mult;
      kinds.set('Cat', (kinds.get('Cat') || 0) + cats);
      entered += cats; perms += cats;
      let step = cats;
      const had = blessing;
      // Ascend is checked continuously while a permanent with ascend is on the battlefield.
      if (!blessing && perms >= 10) blessing = true;
      const copied = blessing;
      if (copied) {
        const copies = entered * mult;
        for (const [k, v] of kinds) kinds.set(k, v + v * mult);
        entered += copies; perms += copies; step += copies;
      }
      made += step;
      steps.push({ trigger: i, cats, gotBlessing: !had && blessing, copied, madeThisStep: step, enteredThisTurn: entered, permanents: perms });
    }
  }
  if (!blessing && perms >= 10 && prides > 0) blessing = true;
  const tokens = [...kinds].map(([name, count]) => ({ name, count })).filter(t => t.count > 0);
  return { steps, tokens, made, enteredThisTurn: entered, permanents: perms, blessing, capped: entered >= BIG };
}

/** How many more permanents you need for the city's blessing, counting the Cat the first trigger makes. */
export function permanentsShort(inp: Pick<OcelotInput, 'permanents' | 'blessing' | 'gainedLife' | 'doublers' | 'prides'>): number {
  if (inp.blessing) return 0;
  const cat = inp.gainedLife && inp.prides > 0 ? 2 ** Math.max(0, Math.floor(inp.doublers)) : 0;
  return Math.max(0, 10 - Math.floor(inp.permanents) - cat);
}
