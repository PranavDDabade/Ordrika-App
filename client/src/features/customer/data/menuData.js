import avocadoToastImg from '../../../assets/images/dishes/avocado-toast.webp';
import icedOatLatteImg from '../../../assets/images/dishes/iced-oat-latte.webp';
import harvestBowlImg from '../../../assets/images/dishes/harvest-bowl.webp';

export const CAFE_INFO = {
  name: 'WILLOW & OAK',
  table: 'TABLE 08',
  tableLabel: 'Table 08',
};

export const CATEGORIES = ['Popular', 'Breakfast', 'Coffee'];

export const SEASONAL_PROMO = {
  title: 'Your morning, made better.',
  subtitle: 'Coffee + any toast · save 15%',
};

export const MENU_ITEMS = [
  {
    id: 'avocado-toast',
    name: 'Avocado toast',
    description: 'Poached egg · sourdough',
    fullDescription:
      'Smashed avocado, a perfectly poached egg, chili flakes and garden herbs on toasted sourdough.',
    price: 12.5,
    image: avocadoToastImg,
    categories: ['Popular', 'Breakfast'],
    badges: [
      { label: 'Vegetarian', tone: 'secondary' },
      { label: 'Gluten · Egg', tone: 'warning' },
    ],
    addOns: [{ id: 'extra-poached-egg', label: 'Extra poached egg', price: 2.0 }],
  },
  {
    id: 'iced-oat-latte',
    name: 'Iced oat latte',
    description: 'Double espresso · oat milk',
    fullDescription:
      'House-roasted double espresso poured over cold oat milk and ice for a smooth, balanced finish.',
    price: 5.5,
    image: icedOatLatteImg,
    categories: ['Popular', 'Coffee'],
    badges: [
      { label: 'Dairy-free', tone: 'secondary' },
      { label: 'Oat', tone: 'warning' },
    ],
    addOns: [{ id: 'extra-shot', label: 'Extra espresso shot', price: 1.5 }],
  },
  {
    id: 'harvest-bowl',
    name: 'Harvest bowl',
    description: 'Quinoa · greens · tahini',
    fullDescription:
      'Warm tri-color quinoa, roasted seasonal vegetables, crispy chickpeas, avocado, and lemon tahini dressing.',
    price: 14.0,
    image: harvestBowlImg,
    categories: ['Popular', 'Breakfast'],
    badges: [
      { label: 'Plant-based', tone: 'secondary' },
      { label: 'Sesame', tone: 'warning' },
    ],
    addOns: [{ id: 'add-poached-egg', label: 'Add poached egg', price: 2.0 }],
  },
];

export const INITIAL_CART_ENTRIES = [
  {
    lineId: 'avocado-toast',
    itemId: 'avocado-toast',
    quantity: 1,
    selectedAddOns: [],
    specialInstructions: '',
  },
  {
    lineId: 'iced-oat-latte',
    itemId: 'iced-oat-latte',
    quantity: 1,
    selectedAddOns: [],
    specialInstructions: '',
  },
];

export function formatPrice(amount) {
  return `$${amount.toFixed(2)}`;
}
