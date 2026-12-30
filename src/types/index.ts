/** A selectable add-on shown on a guest menu item. */
export interface MenuAddon {
  id: string
  name: string
  price: number
}

/** Guest-facing menu item shape used by the public QR menu. */
export interface CustomerMenuItem {
  id: string
  categoryId: string
  category: string
  name: string
  description: string
  image?: string
  imageUrl?: string
  price: number
  foodType: 'veg' | 'non-veg'
  isVegetarian: boolean
  available: boolean
  isActive: boolean
  popular?: boolean
  addons: MenuAddon[]
}
