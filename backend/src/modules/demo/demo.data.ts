/**
 * Static content of the recruiter demo restaurant.
 * Prices are in paise. Emails use example.com, which never receives mail.
 */

import type { FoodType, SystemRole } from '@prisma/client';

export const DEMO_RESTAURANT = {
  slug: 'demo-spice-route',
  name: 'Spice Route Kitchen',
  location: 'Connaught Place, New Delhi',
  description: 'RestroFlow live demo. Shared by everyone and reset every night.',
  branchName: 'Connaught Place',
  branchAddress: 'N-12, Connaught Place, New Delhi 110001',
  branchPhone: '+911140000000',
} as const;

export type DemoRoleKey = 'admin' | 'manager' | 'cashier' | 'waiter' | 'kitchen';

export const DEMO_STAFF: Array<{ key: DemoRoleKey; role: SystemRole; name: string; email: string }> = [
  { key: 'admin', role: 'RESTAURANT_ADMIN', name: 'Priya Sharma', email: 'demo.admin@example.com' },
  { key: 'manager', role: 'MANAGER', name: 'Rohit Verma', email: 'demo.manager@example.com' },
  { key: 'cashier', role: 'CASHIER', name: 'Neha Gupta', email: 'demo.cashier@example.com' },
  { key: 'waiter', role: 'WAITER', name: 'Arjun Singh', email: 'demo.waiter@example.com' },
  { key: 'kitchen', role: 'KITCHEN_STAFF', name: 'Meera Iyer', email: 'demo.kitchen@example.com' },
];

export const DEMO_ROLE_KEYS = DEMO_STAFF.map((s) => s.key);

export interface DemoDish {
  name: string;
  price: number;
  foodType: FoodType;
  description?: string;
  popular?: boolean;
  /** "spice" and/or "extras" modifier groups */
  modifiers?: Array<'spice' | 'extras'>;
}

export const DEMO_MENU: Array<{ category: string; description: string; dishes: DemoDish[] }> = [
  {
    category: 'Starters',
    description: 'From the tandoor and the wok',
    dishes: [
      { name: 'Paneer Tikka', price: 28000, foodType: 'VEG', description: 'Cottage cheese, peppers and onion, char-grilled', popular: true, modifiers: ['spice'] },
      { name: 'Hara Bhara Kebab', price: 22000, foodType: 'VEG', description: 'Spinach, peas and potato patties' },
      { name: 'Chicken Tikka', price: 34000, foodType: 'NON_VEG', description: 'Boneless chicken in yoghurt marinade', popular: true, modifiers: ['spice'] },
      { name: 'Chilli Chicken', price: 32000, foodType: 'NON_VEG', description: 'Indo-Chinese, tossed with peppers', modifiers: ['spice'] },
      { name: 'Veg Spring Roll', price: 19000, foodType: 'VEG', description: 'Crisp rolls with sweet chilli dip' },
    ],
  },
  {
    category: 'Main Course',
    description: 'Slow-cooked curries',
    dishes: [
      { name: 'Butter Chicken', price: 38000, foodType: 'NON_VEG', description: 'Tandoori chicken in a buttery tomato gravy', popular: true, modifiers: ['spice', 'extras'] },
      { name: 'Dal Makhani', price: 26000, foodType: 'VEG', description: 'Black lentils simmered overnight', popular: true, modifiers: ['extras'] },
      { name: 'Kadai Paneer', price: 30000, foodType: 'VEG', description: 'Paneer with peppers and kadai masala', modifiers: ['spice', 'extras'] },
      { name: 'Rogan Josh', price: 42000, foodType: 'NON_VEG', description: 'Kashmiri lamb curry', modifiers: ['spice'] },
      { name: 'Amritsari Chole', price: 22000, foodType: 'VEG', description: 'Chickpeas in a tangy spiced gravy', modifiers: ['spice'] },
    ],
  },
  {
    category: 'Biryani & Rice',
    description: 'Dum-cooked in sealed handis',
    dishes: [
      { name: 'Chicken Dum Biryani', price: 36000, foodType: 'NON_VEG', description: 'Served with raita and salan', popular: true, modifiers: ['spice'] },
      { name: 'Veg Biryani', price: 28000, foodType: 'VEG', description: 'Seasonal vegetables, saffron rice', modifiers: ['spice'] },
      { name: 'Jeera Rice', price: 16000, foodType: 'VEG', description: 'Basmati with cumin' },
    ],
  },
  {
    category: 'Breads',
    description: 'Fresh from the tandoor',
    dishes: [
      { name: 'Butter Naan', price: 6000, foodType: 'VEG' },
      { name: 'Garlic Naan', price: 7500, foodType: 'VEG' },
      { name: 'Tandoori Roti', price: 3500, foodType: 'VEG' },
      { name: 'Lachha Paratha', price: 7000, foodType: 'VEG' },
    ],
  },
  {
    category: 'Desserts',
    description: 'Something sweet',
    dishes: [
      { name: 'Gulab Jamun', price: 11000, foodType: 'VEG', description: 'Two pieces, served warm' },
      { name: 'Rasmalai', price: 14000, foodType: 'VEG', description: 'Saffron milk, pistachio' },
    ],
  },
  {
    category: 'Beverages',
    description: 'Hot and cold',
    dishes: [
      { name: 'Masala Chai', price: 5000, foodType: 'VEG' },
      { name: 'Sweet Lassi', price: 9000, foodType: 'VEG', popular: true },
      { name: 'Fresh Lime Soda', price: 8000, foodType: 'VEG' },
      { name: 'Cold Coffee', price: 13000, foodType: 'VEG' },
    ],
  },
];

export const DEMO_MODIFIERS = {
  spice: { name: 'Spice level', minSelection: 0, maxSelection: 1, options: [['Mild', 0], ['Medium', 0], ['Spicy', 0]] as Array<[string, number]> },
  extras: { name: 'Extras', minSelection: 0, maxSelection: 2, options: [['Extra butter', 3000], ['Extra cheese', 4000]] as Array<[string, number]> },
} as const;

export const DEMO_TABLES: Array<[label: string, capacity: number]> = [
  ['Table 1', 2], ['Table 2', 2], ['Table 3', 4], ['Table 4', 4],
  ['Table 5', 4], ['Table 6', 6], ['Table 7', 6], ['Table 8', 8],
];

/** Phone numbers in the +91 90000 001xx range (made up, never contacted). */
export const DEMO_CUSTOMERS: string[] = [
  'Aditi Rao', 'Karan Mehta', 'Sneha Pillai', 'Vikram Nair', 'Ananya Das', 'Rahul Bose', 'Pooja Kulkarni', 'Siddharth Jain',
  'Kavya Reddy', 'Aman Khanna', 'Ishita Ghosh', 'Nikhil Joshi', 'Riya Chatterjee', 'Manish Yadav', 'Tanvi Shah', 'Harsh Malhotra',
  'Divya Menon', 'Gaurav Saxena', 'Nisha Kapoor', 'Varun Bhatia', 'Shreya Agarwal', 'Abhishek Pandey', 'Meghna Sinha', 'Yash Thakur',
];

export const demoCustomerPhone = (index: number) => `+9190000001${String(index).padStart(2, '0')}`;
