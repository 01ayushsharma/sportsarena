/**
 * Venue photos for the public gallery. Put image files in `apps/web/public/gallery/` and list them
 * here with alt text in both languages (the owner adds real photos before launch).
 */
export type GalleryPhoto = {
  src: `/gallery/${string}`;
  width: number;
  height: number;
  altEn: string;
  altHi: string;
};

export const GALLERY: readonly GalleryPhoto[] = [];
