/**
 * Public QR Types - Milestone 14
 * Type definitions for public QR code resolution
 */

/**
 * Public QR resolution response
 * Returns only the information needed for guest menu experience
 * Does NOT expose internal database IDs or sensitive data
 */
export interface PublicQRResponse {
  /** Restaurant information */
  restaurant: {
    slug: string;
    name: string;
    currency: string;
  };
  /** Branch information */
  branch: {
    id: string;
    name: string;
    address: string | null;
  };
  /** Table information */
  table: {
    label: string;
    capacity: number | null;
  };
  /** URL to access the menu */
  menuUrl: string;
}
