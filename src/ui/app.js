// Root: screen routing + run progression. Screens are dumb; all run mutations happen here.
import { html, useState, useEffect, useRef, useCallback, motion } from './lib.js';
import { secureRandom, randomSeed } from '../core/rng.js';
import { CardPick } from './components.js';
import { Icon } from './icons.js';
import { MenuScreen } from './screens/menu.js';
import { MapScreen } from './screens/map.js';
import { SetupScreen, SettingsScreen } from './screens/setup.js';
import { GameScreen } from './screens/game.js';
import { HowToOverlay, ResumeOverlay, DailyOverlay, ShareOverlay } from './screens/overlays.js';
import { loadDaily, dailyReady } from '../game/daily.js';
import { logBalance, askBalance, answerBalance } from '../game/balance-log.js';
import { setFullscreen } from './fullscreen.js';
import { setSfxEnabled, setSfxVolume, setMusicEnabled, startAmbient, setMusicScene, playSfx } from './sfx.js';
import { MinisScreen } from './screens/minis.js';
import { ZenScreen } from './screens/zen.js';
import { WaterScreen } from './screens/water.js';
import { BoatRaceScreen } from './screens/boatrace.js';
import { ShopScreen } from './screens/shop.js';
import { GalleryScreen } from './screens/gallery.js';
import { AchievementsScreen } from './screens/achievements.js';
import { MODIFIERS, DUO_MECHANICS } from '../data/modifiers.js';
import { MINIGAMES } from '../data/minigame-catalog.js';
import { loadRun, saveRun, clearRun, createRun, completeNode, enterLevel, resetLevel, dropLevel, loadSettings, saveSettings, loadUnlocked, unlockMini, unlockBoss, loadBosses, floorTier, DEFAULT_SETTINGS, withPrefs, takeNewDemos } from '../game/run.js';
import { COINS_PER_NODE, addCoins, addToHand, themeOwned, consumeCard, seeCards } from '../game/shop.js';
import { ZEN_NAMES, addZenSeeds, pickSeed } from '../game/zen.js';
import { popSeed } from './coins.js';
import { PICKUP_ART } from './zen-art.js';
import { MUTATIONS, pickMutationChoices } from '../data/mutations.js';
import { award, bump, collect, loadAchievements, seeMutations } from '../game/achievements.js';
import { Moments } from './moments.js';
import { playDemo, mutationDemo } from './demos.js';
import { BOSS_IDS } from '../data/bosses.js';
import { applyTheme } from '../data/themes.js';
import { CARDS, HAND_LIMIT, STARTER_CARDS, handFull, pickCardChoices } from '../game/cards.js';
import { t, tp } from '../i18n/index.js';
import { cloudAutoSave, cloudAutoPull, recoveryEmail, cloudLinkError } from '../game/cloud.js';

const REST_CARDS = [
  { id: 'extra_mut', name: t('boon.extra_mut', 'Meditar'), desc: t('boon.extra_mut.desc', 'Elige una mutación de entre tres.'), icon: 'scroll', kind: 'rest' },
  { id: 'promote_one', name: t('boon.promote_one', 'Ascenso'), desc: t('boon.promote_one.desc', 'Un peón empieza el próximo nodo como reina.'), icon: 'queen', kind: 'rest' },
  { id: 'fury_now', name: t('boon.fury_now', 'Impulso'), desc: t('boon.fury_now.desc', '+1 movimiento sin captura por turno en el próximo nodo.'), icon: 'boot', kind: 'rest' },
];
const BAG_CARDS = [
  { id: 'mut', name: t('boon.mut', 'Frasco extraño'), desc: t('boon.mut.desc', 'Una mutación al azar, ahora mismo.'), icon: 'flask', rarity: 'rare', kind: 'boon' },
  { id: 'deck', name: t('boon.deck', 'Mazo táctico'), desc: t('boon.deck.desc', 'Dos cartas tácticas al azar para tu mano.'), icon: 'hand', rarity: 'rare', kind: 'boon' },
  { id: 'extra_pawn', name: t('boon.extra_pawn', 'Recluta'), desc: t('boon.extra_pawn.desc', '+1 peón en tu formación en el próximo nodo.'), icon: 'pawn', kind: 'boon' },
  { id: 'fury', name: t('boon.fury', 'Furia menor'), desc: t('boon.fury.desc', '+1 movimiento sin captura por turno, permanente (máx. 3).'), icon: 'boot', rarity: 'rare', kind: 'boon' },
  { id: 'extra_rook', name: t('boon.extra_rook', 'Torre mercenaria'), desc: t('boon.extra_rook.desc', '+1 torre en tu última fila en el próximo nodo.'), icon: 'rook', kind: 'boon' },
];
const shuffle3 = (arr) => {
  const shuffled = arr.slice();
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(secureRandom() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  return shuffled.slice(0, 3);
};
// A won minigame pays a mutation or a piece the army already knows.
const MINI_PRIZES = BAG_CARDS.filter((c) => ['mut', 'extra_rook', 'extra_pawn'].includes(c.id));
const ONE_SHOT =['promoteOne', 'furyNow', 'extraPawn', 'extraRook'];

export function App() {
  const [screen, setScreen] = useState(() => (recoveryEmail() || cloudLinkError() ? 'settings' : 'menu')); // vuelta de un enlace del correo: a Perfil
  const [run, setRunState] = useState(loadRun);
  const [node, setNode] = useState(null);
  const [seats, setSeats] = useState(null);
  const [versus, setVersus] = useState(null); // partida local suelta: no toca la run ni sus cartas
  const [gameKey, setGameKey] = useState(0);
  const [resume, setResume] = useState(null); // partida guardada que se retoma (run.suspended.match)
  const [ask, setAsk] = useState(null); // nivel dejado a medias: continuar o reiniciar
  const [reward, setReward] = useState(null); // { kind, cards }
  const [reveal, setReveal] = useState(null); // mutación del Frasco extraño, que se enseña antes del mapa
  const [howTo, setHowTo] = useState(false);
  const [daily, setDaily] = useState(false); // hoja del regalo diario
  const [dailyOn, setDailyOn] = useState(() => dailyReady(loadDaily()));
  const [raceMode, setRaceMode] = useState('boats'); // carrera del Jardín de Agua: barcos o koi
  const [freeMini, setFreeMini] = useState(null); // minigame played from the menu, outside a run
  const [freeKey, setFreeKey] = useState(0);
  const [miniKey, setMiniKey] = useState(0); // remonta el minijuego del mapa al cambiar de dificultad
  const [shopFrom, setShopFrom] = useState('zen'); // a dónde vuelve la tienda
  const [achFrom, setAchFrom] = useState({ back: 'menu' }); // a dónde vuelven los Logros y qué logro enfocar
  const [settings, setSettings] = useState(loadSettings);
  const curtain = useRef(null);
  const busy = useRef(false);

  const setRun = useCallback((next) => setRunState((prev) => {
    const v = typeof next === 'function' ? next(prev) : next;
    v ? saveRun(v) : clearRun();
    return v;
  }), []);

  // En el cuerpo, antes de montar: el diorama del menú construye su mesa en un efecto hijo
  // y necesita data-art (y las variables) ya puestos para pintar las piezas a píxel.
  applyTheme(settings.theme);
  document.documentElement.dataset.filter = settings.filter || 'off';
  document.documentElement.dataset.camera = settings.camera || 'tilt'; // la cámara también inclina las mesas propias de los minis
  useEffect(() => { saveSettings(settings); }, [settings]);
  // Con cuenta, la nube se pone al día sola al cambiar de pantalla y al dejar la pestaña.
  useEffect(() => { cloudAutoSave(); }, [screen]);
  useEffect(() => {
    const pull = () => !document.hidden && cloudAutoPull().then((got) => got && location.reload());
    pull();
    document.addEventListener('visibilitychange', pull);
    return () => document.removeEventListener('visibilitychange', pull);
  }, []);
  useEffect(() => { const hide = () => document.hidden && cloudAutoSave(0); document.addEventListener('visibilitychange', hide); return () => document.removeEventListener('visibilitychange', hide); }, []);
  // Jardín Zen: se abre al terminar o dejar atrás el tutorial (también para partidas de antes de esta regla).
  const zenOpen = loadAchievements().includes('zen_open');
  // Regalo diario: se ofrece solo al volver al menú (nunca en una partida) y con el jardín ya abierto.
  useEffect(() => {
    if (screen !== 'menu' || !zenOpen || run?.tutorial) return;
    const ready = dailyReady(loadDaily());
    setDailyOn(ready);
    if (ready) setDaily(true);
  }, [screen, zenOpen]);
  useEffect(() => { if (!zenOpen && (settings.tutorialSeen || loadAchievements().length) && !run?.tutorial) award('zen_open'); }, [run?.tutorial]);
  useEffect(() => { setSfxEnabled(settings.sound); setSfxVolume(settings.volume); }, [settings.sound, settings.volume]);
  useEffect(() => { setMusicEnabled(settings.music !== false); }, [settings.music]);
  // El navegador no deja sonar sin un gesto: el fondo arranca con el primer toque. El listener
  // se queda puesto: startAmbient() es idempotente y así vuelve al reactivar la música.
  useEffect(() => {
    const wake = () => startAmbient();
    window.addEventListener('pointerdown', wake);
    return () => window.removeEventListener('pointerdown', wake);
  }, []);
  // La música sigue a la pantalla, al jefe y a la mesa (applyTheme ya puso data-art en este render).
  const boss = screen === 'game' && (node?.isBoss || node?.isMiniBoss);
  const mood = screen === 'zen' || screen === 'water' || screen === 'boatrace' ? 'zen' : screen === 'mini' || screen === 'free-mini' ? 'mini' : boss ? 'boss' : 'normal';
  useEffect(() => { setMusicScene(mood); }, [mood, settings.theme]);
  // Una mesa guardada que no se compró vuelve a la de serie.
  useEffect(() => { if (!themeOwned(settings.theme)) setSettings((s) => ({ ...s, theme: DEFAULT_SETTINGS.theme })); }, []);
  // Hitos que dependen del avance de la run: se revisan al guardarla, en un solo lugar.
  useEffect(() => {
    if (!run) return;
    if (run.currentFloor >= 10) award('deep_run');
    if (run.currentFloor >= 4) award('floor_5');
    if ((run.mutations || []).length >= 5) award('mut_5');
    if ((run.mutations || []).some((id) => MUTATIONS[id]?.rarity === 'epic')) award('mut_epic');
    if ((run.minisWon || 0) >= 3) award('minis_3');
    if ((run.cards || []).filter((id) => !CARDS[id]?.lilac).length >= HAND_LIMIT) award('full_hand');
  }, [run]);

  // Curtain wipe between screens.
  const goTo = useCallback(async (next) => {
    if (busy.current) return;
    busy.current = true;
    playSfx('tap');
    await motion(curtain.current, { clipPath: ['inset(0 0 100% 0)', 'inset(0 0 0% 0)'] }, { duration: 0.28, ease: [0.7, 0, 0.84, 0] });
    setScreen(next);
    await motion(curtain.current, { clipPath: ['inset(0% 0 0 0)', 'inset(100% 0 0 0)'] }, { duration: 0.36, delay: 0.05, ease: [0.16, 1, 0.3, 1] });
    busy.current = false;
  }, []);

  // La primera run de todas es el tutorial; después se puede repetir desde el diorama.
  const newRun = (tutorial = !settings.tutorialSeen && !loadAchievements().length) => {
    if (tutorial) setSettings((s) => ({ ...s, tutorialSeen: true }));
    const r = createRun({ tutorial }); setRun(r); setNode(r.map.nodes[0]); setSeats(null); goTo('setup'); };
  // Partida local: la mesa (mecánica, tamaño, forma) se elige o sale al azar; una serie a 3 o 5
  // rondas sube de piso en cada una, como una run corta, y gana quien llegue antes a la mitad.
  const VERSUS_MODS = ['none', ...DUO_MECHANICS];
  const versusNode = (cfg, round = 0) => {
    const seed = randomSeed();
    const modifier = cfg.mod === 'random' ? VERSUS_MODS[seed % VERSUS_MODS.length] : cfg.mod;
    const board = { size: cfg.size === 'random' ? undefined : cfg.size, shape: cfg.shape === 'random' ? undefined : cfg.shape };
    return { id: `versus-${seed}`, seed, floor: round, versus: true, modifier, board };
  };
  // Cada bando con su mano inicial: en la partida local los dos juegan cartas (una por turno, como en la torre).
  const versusRun = (cfg) => ({ seed: 0, map: { floors: Math.max(cfg.rounds, 1) }, mutations: [], bonuses: {}, cards: [], hands: { light: [...STARTER_CARDS], dark: [...STARTER_CARDS] }, completed: {} });
  const newVersus = (cfg = versus?.cfg || { game: 'chess', mod: 'random', size: 'random', shape: 'random', rounds: 1, goals: 5, diff: 'normal' }) => {
    setVersus({ key: 0, cfg, score: {}, round: 0, run: versusRun(cfg), node: versusNode(cfg) });
    goTo('versus-setup');
  };
  const setVersusCfg = (cfg) => setVersus((v) => ({ ...v, cfg, run: versusRun(cfg), node: versusNode(cfg) }));
  // Fin de una ronda: suma el punto y devuelve la nota de la ficha final.
  const versusRound = (r) => {
    const v = versus, score = { ...v.score }, name = (c) => v.seats.find((s) => s.color === c)?.name;
    if (r.winner) score[r.winner] = (score[r.winner] || 0) + 1;
    const need = Math.floor(v.cfg.rounds / 2) + 1, champ = Object.keys(score).find((c) => score[c] >= need);
    const done = v.cfg.rounds <= 1 || !!champ || v.round + 1 >= v.cfg.rounds;
    setVersus((x) => ({ ...x, prev: x.score, score, ended: true, done }));
    if (done) award('versus_done');
    const head = r.tie ? t('versus.tie', 'Tablas.') : t('game.winner', 'Gana {name}.', { name: r.winnerName });
    if (v.cfg.rounds <= 1) return head;
    const tally = v.seats.map((s) => `${s.name} ${score[s.color] || 0}`).join(' · ');
    return `${head} ${t('versus.series', 'Serie: {tally}.', { tally })}${champ ? ' ' + t('versus.champ', '¡{name} gana la serie!', { name: name(champ) }) : done ? ' ' + t('versus.seriesOver', 'Serie terminada.') : ''}`;
  };
  const versusNext = () => {
    if (!versus?.ended || versus.done) return goTo('menu');
    setVersus((v) => ({ ...v, key: v.key + 1, round: v.round + 1, ended: false, node: versusNode(v.cfg, v.round + 1), run: versusRun(v.cfg) }));
  };
  const openShop = (from) => () => { setShopFrom(from); goTo('shop'); };

  const enterNode = (n) => {
    setNode(n);
    if (run?.suspended?.node === n.id) return setAsk(n);
    setRun((r) => r && dropLevel(r));
    if (n.modifier === 'rest') { setReward({ kind: 'rest', cards: REST_CARDS }); return goTo('reward'); }
    if (n.modifier === 'bag') { setReward({ kind: 'bag', cards: shuffle3(BAG_CARDS) }); return goTo('reward'); }
    if (MODIFIERS[n.modifier]?.mini) {
      // Antitrampa: un mini que se dejó a medias (recarga o cierre) no se vuelve a sortear; cuenta como perdido.
      if (run?.miniOpen === n.id) return setRun(completeNode({ ...run, miniOpen: undefined }, n));
      setRun((r) => r && { ...r, miniOpen: n.id });
      return goTo('mini');
    }
    if (!seats) return goTo('setup');
    startGame(seats, n);
  };

  // Una partida guardada con el tercer bando de antes se termina como estaba; toda mesa nueva es de dos.
  const startGame = (s, n = node, saved = null) => {
    setSeats(saved ? s : s.slice(0, 2));
    setResume(saved);
    if (!saved) setRun((r) => r && enterLevel(r, n));
    setGameKey((k) => k + 1);
    if (settings.fullscreen) setFullscreen(true);
    goTo('game');
  };

  // One-shot bonuses are consumed once the board using them has been dealt.
  useEffect(() => {
    if (screen === 'game' && run?.bonuses && ONE_SHOT.some((k) => run.bonuses[k])) {
      const t = setTimeout(() => setRun((r) => ({ ...r, bonuses: {} })), 0);
      return () => clearTimeout(t);
    }
  }, [screen, gameKey]);

  // Cayó una semilla: la bolsita salta en la pantalla de premio (va al jardín).
  const seedPop = () => setTimeout(() => popSeed({ left: innerWidth / 2 - 20, top: innerHeight * 0.32, width: 40, height: 40 }, PICKUP_ART.seed), 700);
  const mutationReward = (r, coins = 0, seed = null) => {
    if (seed) seedPop();
    const choices = pickMutationChoices(Date.now(), r.mutations);
    if (!choices.length) return goTo('map');
    setReward({ kind: 'mutation', coins, seed, cards: choices.map((id) => ({ ...MUTATIONS[id], kind: 'mutation', stack: r.mutations.filter((x) => x === id).length + 1 })) });
    goTo('reward');
  };
  const cardReward = (coins = 0, seed = null) => {
    if (seed) seedPop();
    const ids = pickCardChoices(Date.now()); seeCards(ids);
    setReward({ kind: 'tactic', coins, seed, cards: ids.map((id) => ({ ...CARDS[id], kind: 'tactic' })) });
    goTo('reward');
  };

  // Slay the Spire rhythm: normal fights give a tactic card, elites give a mutation; every win pays coins.
  const onWin = (bossId, { toMenu } = {}) => {
    award('first_win');
    if (bump('wins') >= 50) award('wins_50');
    const kind = node.isBoss ? 'boss' : node.isMiniBoss ? 'miniBoss' : node.modifier === 'elite' ? 'elite' : 'normal';
    const coins = COINS_PER_NODE[kind];
    addCoins(coins);
    const seed = pickSeed();
    addZenSeeds(seed, 1);
    if (node.isBoss || node.isMiniBoss) {
      unlockBoss(bossId);
      if (loadBosses().length >= BOSS_IDS.length) award('all_bosses');
    }
    if (node.isBoss) {
      award('boss_slain');
      { const runs = bump('runs'); if (runs >= 3) award('runs_3'); if (runs >= 10) award('runs_10'); if (runs >= 25) award('runs_25'); }
      if (run.map.floors >= 12) award('long_run');
      if (!(run.mutations || []).length) award('pure_boss');
      if (settings.difficulty === 'dificil' && !run.tutorial) award('hard_run');
      if (run.tutorial) { award('tutorial_done'); award('zen_open'); }
      clearRun(); setRunState(null); return toMenu ? goTo('menu') : newRun();
    }
    if (node.isMiniBoss) { const next = completeNode(run, node); setRun(next); return mutationReward(next, coins, seed); }
    const next = completeNode(run, node);
    setRun(next);
    if (node.modifier === 'elite') return mutationReward(next, coins, seed);
    cardReward(coins, seed);
  };

  // Minigame inside the run: a win unlocks it and pays a prize; a loss just spends the node.
  const onMiniEnd = (won) => {
    logBalance('mini', { mod: node.modifier, won: !!won, run: true, diff: floorTier(node.floor, run.map.floors), floor: node.floor });
    if (!won) { setRun(completeNode({ ...run, miniOpen: undefined }, node)); return goTo('map'); }
    award('mini_won');
    if (floorTier(node.floor, run.map.floors) === 'dificil') { award('mini_hard'); if (collect('hardMinis', node.modifier) >= 3) award('hard_trio'); }
    if (bump('miniWins') >= 25) award('minis_25');
    unlockMini(node.modifier);
    if (loadUnlocked().length >= Object.values(MODIFIERS).filter((m) => m.mini).length) award('all_minis');
    // El nodo se cierra ya: recargar en la pantalla del premio no deja volver a jugarlo y cobrar otra vez.
    setRun((r) => completeNode({ ...r, miniOpen: undefined, minisWon: (r.minisWon || 0) + 1 }, node));
    const coins = COINS_PER_NODE.normal, seed = pickSeed();
    addCoins(coins);
    addZenSeeds(seed, 1);
    setReward({ kind: 'mini', coins, seed, cards: MINI_PRIZES });
    seedPop();
    goTo('reward');
  };

  // Salir de un mini de la run es rendirse: si no, se podría salir y entrar hasta que toque una posición fácil.
  const leaveMini = Object.assign(() => onMiniEnd(false), { confirm: t('mini.leaveLoses', 'Salir cuenta como derrota. Pulsa otra vez') });

  const onReward = (card) => {
    if (['mutation', 'tactic', 'bag', 'rest', 'mini'].includes(reward.kind)) logBalance('pick', { pool: reward.kind, offered: reward.cards.map((c) => c.id), id: card.id, floor: node.floor });
    if (reward.kind === 'mutation') { setRun((r) => ({ ...r, mutations: [...r.mutations, card.id] })); return goTo('map'); }
    if (reward.kind === 'tactic' && handFull(run.cards, card.id)) {
      const cards = [...run.cards, card.id].map((id, slot) => ({ ...CARDS[id], kind: 'tactic', id: `${id}#${slot}`, slot })).filter((c) => !!c.lilac === !!CARDS[card.id].lilac);
      return setReward({ kind: 'swap', incoming: card.id, cards });
    }
    if (reward.kind === 'tactic') { setRun((r) => addToHand(r, [card.id])); return goTo('map'); }
    if (reward.kind === 'swap') {
      if (card.slot < run.cards.length) setRun((r) => addToHand(consumeCard(r, card.slot), [reward.incoming]));
      return goTo('map');
    }
    if (reward.kind === 'rest') {
      if (card.id === 'extra_mut') { const next = completeNode(run, node); setRun(next); return mutationReward(next); }
      setRun((r) => completeNode(r, node, { bonuses: { ...r.bonuses, [card.id === 'promote_one' ? 'promoteOne' : 'furyNow']: true } }));
      return goTo('map');
    }
    const drunk = card.id === 'mut' ? pickMutationChoices(Date.now(), run.mutations)[0] : null;
    setRun((r) => {
      let mutations = r.mutations;
      const bonuses = { ...r.bonuses };
      if (card.id === 'extra_pawn') bonuses.extraPawn = true;
      if (card.id === 'extra_rook') bonuses.extraRook = true;
      if (card.id === 'fury' && mutations.filter((m) => m === 'fury').length < 3) mutations = [...mutations, 'fury'];
      if (drunk) mutations = [...mutations, drunk];
      const deck = card.id === 'deck' && pickCardChoices(Date.now(), 2); if (deck) seeCards(deck);
      const withCards = deck ? addToHand(r, deck) : r;
      return completeNode(withCards, node, { mutations, bonuses });
    });
    if (drunk) setReveal(drunk);
    else goTo('map');
  };

  const REWARD_TEXT = {
    mutation: [t('reward.mutation', 'Elige una mutación'), t('reward.mutationSub', 'Se aplica a tu ejército durante el resto de la run.')],
    tactic: [t('reward.tactic', 'Elige una carta'), t('reward.tacticSub', 'Va a tu mano y la juegas durante una partida, una por turno. Máximo {n}: si está llena, eliges cuál sale.', { n: HAND_LIMIT })],
    swap: [t('reward.swap', 'Mano llena'), t('reward.swapSub', 'Caben {n} cartas: elige la que sale (puede ser la nueva).', { n: HAND_LIMIT })],
    rest: [t('reward.rest', 'Un momento de calma'), t('reward.restSub', 'Elige un beneficio para el camino.')],
    bag: [t('reward.bag', 'Encuentras una bolsa'), t('reward.bagSub', 'Llévate un objeto.')],
    mini: [t('reward.mini', '¡Minijuego superado!'), t('reward.miniSub', 'Elige tu premio. Ya puedes jugarlo cuando quieras desde el menú.')],
  };
  const Mini = MINIGAMES[node?.modifier]?.Screen;
  const FreeMini = MINIGAMES[freeMini]?.Screen;

  return html`
    ${screen === 'menu' && html`<${MenuScreen} hasRun=${!!run} inTutorial=${!!run?.tutorial && !zenOpen} onNew=${() => newRun()} onTutorial=${() => newRun(true)} onContinue=${() => goTo('map')} onHowTo=${() => setHowTo(true)} onSettings=${() => goTo('settings')} onMinis=${loadUnlocked().length ? () => goTo('minis') : null} onZen=${zenOpen ? () => goTo('zen') : null} onShop=${openShop('menu')} onGallery=${() => goTo('gallery')} onAchievements=${() => { setAchFrom({ back: 'menu' }); goTo('achievements'); }} onVersus=${() => newVersus()} onDaily=${zenOpen ? () => setDaily(true) : null} dailyOn=${dailyOn} settings=${settings} setSettings=${setSettings} />`}
    ${daily && html`<${DailyOverlay} onClose=${() => { setDaily(false); setDailyOn(dailyReady(loadDaily())); }} />`}
    ${screen === 'settings' && html`<${SettingsScreen} settings=${settings} setSettings=${setSettings} onBack=${() => goTo('menu')} />`}
    ${screen === 'map' && run && html`<${MapScreen} key=${run.lastNode || 'start'} run=${run} onBack=${() => goTo('menu')} onSelect=${enterNode} onShop=${openShop('map')} />`}
    ${screen === 'setup' && node && html`<${SetupScreen} node=${node} run=${run} settings=${settings} setSettings=${setSettings} onHowTo=${() => setHowTo(true)} onBack=${() => goTo(run && Object.keys(run.completed).length ? 'map' : 'menu')} onStart=${startGame}
      onPrefs=${run && !run.tutorial && !Object.keys(run.completed).length ?(prefs) => { const r = withPrefs(run, prefs); setRun(r); setNode(r.map.nodes[0]); } : null} />`}
    ${screen === 'versus-setup' && versus && html`<${SetupScreen} versus node=${versus.node} run=${versus.run} settings=${settings} setSettings=${setSettings} onBack=${() => goTo('menu')}
      versusCfg=${versus.cfg} onVersusCfg=${setVersusCfg}
      onStart=${(s) => { setVersus((v) => ({ ...v, seats: s, score: {}, round: 0, ended: false, done: false, node: v.round ? versusNode(v.cfg) : v.node })); goTo(MODIFIERS[versus.cfg.game]?.duo ? 'versus-mini' : 'versus'); }} />`}
    ${screen === 'versus-mini' && versus?.seats && html`<${MINIGAMES[versus.cfg.game].Screen} key=${'vm-' + versus.key} sub=${t('menu.versus', 'Partida local')} settings=${settings} setSettings=${setSettings}
      diff=${versus.cfg.diff} duo=${{ goals: versus.cfg.goals, names: versus.seats.map((s) => s.name) }} endLabel=${t('versus.toMenu', 'Al menú')} onBack=${() => goTo('menu')} onEnd=${() => { award('duo_mini'); goTo('menu'); }}
      onRestart=${() => setVersus((v) => ({ ...v, key: v.key + 1 }))} />`}
    ${screen === 'versus' && versus?.seats && html`<${GameScreen} key=${versus.node.id + '-' + versus.key}
      node=${versus.node} run=${versus.run} seats=${versus.seats} settings=${settings} setSettings=${setSettings} exitLabel=${versus.ended && !versus.done ? t('versus.next', 'Siguiente ronda') : t('versus.toMenu', 'Al menú')}
      onRound=${versusRound} onExit=${versusNext} onMenu=${() => goTo('menu')} onAbandon=${() => goTo('menu')} onWin=${versusNext}
      onUseCard=${(i, color) => setVersus((v) => ({ ...v, run: { ...v.run, hands: { ...v.run.hands, [color]: v.run.hands[color].filter((_, j) => j !== i) } } }))} onRestart=${() => setVersus((v) => ({ ...v, key: v.key + 1, ended: false, done: false, score: v.ended ? v.prev : v.score, run: versusRun(v.cfg) }))} onHowTo=${() => setHowTo(true)} />`}
    ${screen === 'reward' && reward && html`<${CardPick} key=${reward.kind + reward.cards.map((c) => c.id).join()}
      title=${REWARD_TEXT[reward.kind][0]}
      subtitle=${REWARD_TEXT[reward.kind][1] + (reward.coins ? ' ' + tp('reward.coins', reward.coins, 'La victoria paga {n} moneda del jardín.', 'La victoria paga {n} monedas del jardín.') : '') + (reward.seed ? ' ' + t('reward.seed', 'Cayó una semilla de {kind}.', { kind: ZEN_NAMES[reward.seed] }) : '')}
      cards=${reward.cards} onConfirm=${onReward} confirmLabel=${reward.kind === 'swap' ? t('reward.dropThis', 'Que salga esta') : undefined} />`}
    ${screen === 'game' && node && seats && run && html`<${GameScreen} key=${node.id + '-' + gameKey}
      node=${node} run=${run} seats=${seats} settings=${settings} setSettings=${setSettings}
      onExit=${() => goTo('map')} onMenu=${() => goTo('menu')} onAbandon=${() => { setRun(null); goTo('menu'); }}
      onUseCard=${(i) => setRun((r) => consumeCard(r, i))} resume=${resume} onShop=${openShop('game')}
      onSuspend=${(match) => setRun((r) => ({ ...r, suspended: { node: node.id, seats, match } }))}
      onWin=${onWin} onRestart=${() => { setResume(null); setSeats((s) => s.slice(0, 2)); setRun((r) => resetLevel(r)); setGameKey((k) => k + 1); }} onHowTo=${() => setHowTo(true)} />`}
    ${!daily && (screen === 'menu' || screen === 'map') && settings.share == null && askBalance() && html`<${ShareOverlay} onAnswer=${(yes) => { answerBalance(yes); setSettings((s) => ({ ...s, share: yes })); }} />`}
    ${ask && html`<${ResumeOverlay} onClose=${() => setAsk(null)}
      onContinue=${() => { const s = run.suspended; setAsk(null); setRun((r) => ({ ...r, suspended: undefined })); startGame(s.seats, ask, s.match); }}
      onRestart=${() => { const s = run.suspended; setAsk(null); setRun((r) => resetLevel(r)); startGame(s.seats, ask); }} />`}
    ${screen === 'mini' && Mini && html`<${Mini} key=${node.id + '-' + miniKey} sub=${t('mini.floorSub', 'Piso {n} · minijuego', { n: node.floor + 1 })} onBack=${leaveMini} onEnd=${onMiniEnd}
      diff=${floorTier(node.floor, run.map.floors)}
      settings=${settings} setSettings=${setSettings} onRestart=${() => setMiniKey((k) => k + 1)} />`}
    ${screen === 'minis' && html`<${MinisScreen} unlocked=${loadUnlocked()} onBack=${() => goTo('menu')} onPlay=${(id) => { setFreeMini(id); setFreeKey((k) => k + 1); goTo('free-mini'); }} />`}
    ${screen === 'free-mini' && FreeMini && html`<${FreeMini} key=${freeKey} sub=${t('mini.free', 'Partida libre')} onBack=${() => goTo('minis')}
      endLabel=${t('mini.again', 'Otra partida')}
      onEnd=${(won) => { logBalance('mini', { mod: freeMini, won: !!won, run: false, diff: settings.miniDiff?.[freeMini] || 'normal' }); if (won) award('free_mini'); setFreeKey((k) => k + 1); }}
      settings=${settings} setSettings=${setSettings} onRestart=${() => setFreeKey((k) => k + 1)} />`}
    ${screen === 'zen' && html`<${ZenScreen} onBack=${() => goTo('menu')} onShop=${openShop('zen')} onGarden=${goTo} />`}
    ${screen === 'water' && html`<${WaterScreen} onBack=${() => goTo('menu')} onGarden=${goTo} onRace=${(m) => { setRaceMode(m); goTo('boatrace'); }} onShop=${openShop('water')} shake=${settings.shake} />`}
    ${screen === 'boatrace' && html`<${BoatRaceScreen} key=${raceMode} mode=${raceMode} shake=${settings.shake} onBack=${() => goTo('water')} />`}
    ${screen === 'shop' && html`<${ShopScreen} run=${run} setRun=${setRun} settings=${settings} setSettings=${setSettings} onBack=${() => {
      // Desde una partida: vuelve a la misma partida, donde quedó.
      const s = shopFrom === 'game' && run?.suspended;
      if (!s) return goTo(shopFrom);
      setRun((r) => ({ ...r, suspended: undefined }));
      startGame(s.seats, node, s.match);
    }} />`}
    ${screen === 'gallery' && html`<${GalleryScreen} onBack=${() => goTo('menu')} onAchievements=${(focus) => { setAchFrom({ back: 'gallery', focus }); goTo('achievements'); }} />`}
    ${screen === 'achievements' && html`<${AchievementsScreen} focus=${achFrom.focus} onBack=${() => goTo(achFrom.back)} onGallery=${() => goTo('gallery')} />`}
    ${howTo && html`<${HowToOverlay} onClose=${() => setHowTo(false)} />`}
    ${reveal && html`<${MutationReveal} id=${reveal} onDone=${() => { takeNewDemos(run); setReveal(null); goTo('map'); }} />`}
    <div class="curtain" ref=${curtain}><span>Kure'iChaosChess</span></div>
    <${AchievementToast} />
  `;
}

// Frasco extraño: primero se usa la carta y después se enseña la mutación que tocó, como hace la
// partida con una mutación nueva; así la partida siguiente ya no la repite.
function MutationReveal({ id, onDone }) {
  const ref = useRef(null);
  useEffect(() => {
    const m = new Moments(ref.current, { speed: loadSettings().speed || 1 });
    (async () => {
      await m.cinematic({ title: t('boon.mut', 'Frasco extraño'), sub: t('boon.mutSip', 'Lo bebes de un trago y algo cambia en tu ejército…'), icon: 'flask', anim: 'stomp' });
      await playDemo(m, mutationDemo(id));
      seeMutations([id]);
      onDone();
    })();
    return () => m.destroy();
  }, []);
  return html`<div class="overlay" ref=${ref}></div>`;
}

// Aviso de logro: se encola y sale uno por vez, sin interrumpir la mesa.
function AchievementToast() {
  const [queue, setQueue] = useState([]);
  const [show, setShow] = useState(null);
  useEffect(() => {
    const onAward = (e) => setQueue((q) => [...q, e.detail]);
    window.addEventListener('zugzwang:achievement', onAward);
    return () => window.removeEventListener('zugzwang:achievement', onAward);
  }, []);
  useEffect(() => {
    if (show || !queue.length) return;
    setShow(queue[0]);
    playSfx('achievement');
    setQueue((q) => q.slice(1));
  }, [queue, show]);
  useEffect(() => {
    if (!show) return;
    const t = setTimeout(() => setShow(null), 4200);
    return () => clearTimeout(t);
  }, [show]);
  if (!show) return null;
  return html`<div class="ach-toast" role="status" onClick=${() => setShow(null)}>
    <span class="ach-stamp"><${Icon} name=${show.icon} size=${20} /></span>
    <div>
      <small>${t('ach.unlocked', 'Logro desbloqueado')}</small>
      <b>${show.name}</b>
    </div>
  </div>`;
}
