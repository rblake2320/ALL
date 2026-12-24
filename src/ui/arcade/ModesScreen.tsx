/**
 * Game modes (docs/ARCADE_FIGHT.md): pick how to play. Shows only modes that can be played today. Opened from the main
 * menu or from the pause menu; in the second case the home behind it is stopped and "Home Life" goes back to it.
 */
import { useEffect, useRef } from 'preact/hooks';
import { t } from '../../i18n';
import { useHotkey, useInitialFocus } from '../hooks';
import { Icon } from '../icons';
import { Button } from '../common/Button';
import { useEconomy } from '../store/useEconomy';
import { useGame } from '../hooks';
import './arcade.css';

export function ModesScreen() {
  const game = useGame();
  useEconomy(); // the profile's age decides what may be shown
  const root = useRef<HTMLDivElement>(null);
  useInitialFocus(root, '[data-mode="arcade"]');
  const world = game.sim !== null && game.sim !== undefined;
  const allowed = game.arcadeAllowed;
  const home = () => game.goto(world ? 'game' : 'menu');
  useEffect(() => {
    if (!allowed) home();
  }, [allowed]);
  useHotkey('Escape', home, { enabled: game.dialog === null });
  if (!allowed) return null;
  let household = '';
  try {
    household = world ? (game.sim?.state.household.name ?? '').trim() : '';
  } catch {
    household = '';
  }

  return (
    <div class="sh-screen sh-newgame ar-modes ui-interactive" ref={root} data-testid="modes">
      <div class="sh-newgame__sheet">
        <header class="sh-newgame__head">
          <h1 class="sh-title">{t('modes.title')}</h1>
          <p class="sh-subtitle">{t(world ? 'modes.subtitleWorld' : 'modes.subtitle')}</p>
        </header>
        <div class="ar-modes__grid">
          <button type="button" class="ar-mode ar-mode--home" data-mode="home" onClick={home}>
            <span class="ar-mode__glyph" aria-hidden="true">
              <Icon name="house" size="2rem" />
            </span>
            <span class="ar-mode__name">{t('modes.home')}</span>
            <span class="ar-mode__text">{world ? t('modes.homeBack', { household: household || t('common.unknown') }) : t('modes.homeText')}</span>
          </button>
          <button type="button" class="ar-mode ar-mode--arcade" data-mode="arcade" onClick={() => game.goto('arcade')}>
            <span class="ar-mode__glyph" aria-hidden="true">
              <Icon name="trophy" size="2rem" />
            </span>
            <span class="ar-mode__name">{t('modes.arcade')}</span>
            <span class="ar-mode__text">{t('modes.arcadeText')}</span>
          </button>
        </div>
        <footer class="sh-newgame__foot">
          <Button variant="ghost" icon="chevronLeft" onClick={home} hotkey="Escape">
            {t(world ? 'modes.backGame' : 'modes.backMenu')}
          </Button>
        </footer>
      </div>
    </div>
  );
}
