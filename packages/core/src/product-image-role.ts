export function isProductImageRole(role: unknown) {
  return role === "product" || role === "product_primary" || role === "product_detail";
}

// Before image roles were introduced, QC and listing jobs held only original product images.
// Once any input is tagged, every entry must explicitly declare a product role.
export function productReferences<T extends { role?: string }>(images: T[]) {
  return images.some(image => "role" in image) ? images.filter(image => isProductImageRole(image.role)) : images;
}
