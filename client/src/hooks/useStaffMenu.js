import { useCallback, useEffect, useState } from 'react';
import { normalizePublicMenuItem } from '../services/customerService.js';

const EMPTY_MENU = { items: [], categories: [], taxRateBps: 0 };

/** The menu for an order screen. It loads again whenever `menuTick` changes. */
export function useStaffMenu({ fetchMenu, menuTick }) {
  const [menu, setMenu] = useState(EMPTY_MENU);
  const [menuState, setMenuState] = useState('loading'); // 'loading' | 'ready' | 'error'

  const loadMenu = useCallback(async () => {
    const data = await fetchMenu();
    const next = { ...data, items: data.items.map(normalizePublicMenuItem) };
    setMenu(next);
    setMenuState('ready');
    return next;
  }, [fetchMenu]);

  useEffect(() => {
    loadMenu().catch(() => setMenuState((s) => (s === 'ready' ? s : 'error')));
  }, [loadMenu, menuTick]);

  const retryMenu = () => {
    setMenuState('loading');
    loadMenu().catch(() => setMenuState('error'));
  };

  return { menu, menuState, loadMenu, retryMenu };
}
