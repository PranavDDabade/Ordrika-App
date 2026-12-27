import { useMemo, useState } from 'react';
import CategoryBadges from '../../../features/customer/components/CategoryBadges.jsx';
import MenuSearch from '../../../features/customer/components/MenuSearch.jsx';
import OrderDishSheet from './OrderDishSheet.jsx';
import OrderMenuRow from './OrderMenuRow.jsx';
import OrderNotice from './OrderNotice.jsx';

const ALL = '__all__';
const POPULAR = '__popular__';
/** Nothing typed, every category. The screen keeps the filter, so it survives a look at the review. */
export const NO_DISH_FILTER = Object.freeze({ query: '', category: ALL });

/** The menu as staff see it: search, categories and dishes that go straight into `cart`. */
export default function DishPicker({
  menu,
  menuState,
  onRetry,
  cart,
  filter,
  onFilter,
  layoutGroup,
  listClassName = 'flex flex-col gap-2',
}) {
  const [openItem, setOpenItem] = useState(null);
  const { query, category } = filter;

  const tabs = useMemo(
    () => [
      { id: ALL, name: 'All' },
      ...(menu.items.some((item) => item.isPopular) ? [{ id: POPULAR, name: 'Popular' }] : []),
      ...menu.categories.map(({ id, name }) => ({ id, name })),
    ],
    [menu]
  );
  const activeTab = tabs.some((tab) => tab.id === category) ? category : ALL;

  const visibleItems = useMemo(() => {
    const words = query.trim().toLowerCase();
    return menu.items.filter((item) => {
      if (words) return `${item.name} ${item.categoryName}`.toLowerCase().includes(words);
      if (activeTab === ALL) return true;
      return activeTab === POPULAR ? item.isPopular : item.categoryId === activeTab;
    });
  }, [menu.items, query, activeTab]);

  const plainQuantity = useMemo(
    () => Object.fromEntries(cart.entries.filter((e) => e.lineId === e.itemId).map((e) => [e.itemId, e.quantity])),
    [cart.entries]
  );

  return (
    <>
      <MenuSearch value={query} onChange={(value) => onFilter({ query: value, category })} />
      <CategoryBadges
        categories={tabs}
        activeCategory={activeTab}
        onSelect={(id) => onFilter({ query, category: id })}
        layoutGroup={layoutGroup}
      />
      {menuState === 'loading' ? (
        <div aria-label="Loading the menu" className={listClassName}>
          {[1, 2, 3, 4, 5].map((n) => (
            <div key={n} className="h-[68px] rounded-lg skeleton" />
          ))}
        </div>
      ) : menuState === 'error' ? (
        <OrderNotice tone="danger">
          Could not load the menu.{' '}
          <button type="button" onClick={onRetry} className="font-semibold underline">
            Try again
          </button>
        </OrderNotice>
      ) : visibleItems.length === 0 ? (
        <p className="font-sans text-[14px] text-muted text-center py-8">No dishes found.</p>
      ) : (
        <ul aria-label="Dishes" className={listClassName}>
          {visibleItems.map((item) => (
            <OrderMenuRow
              key={item.id}
              item={item}
              plainQuantity={plainQuantity[item.id] || 0}
              totalQuantity={cart.quantityByItemId[item.id] || 0}
              onAdd={cart.addItem}
              onRemove={cart.decrement}
              onOpen={setOpenItem}
            />
          ))}
        </ul>
      )}
      <OrderDishSheet
        item={openItem}
        quantityInCart={cart.quantityByItemId[openItem?.id] || 0}
        onClose={() => setOpenItem(null)}
        onAdd={cart.addItem}
      />
    </>
  );
}
