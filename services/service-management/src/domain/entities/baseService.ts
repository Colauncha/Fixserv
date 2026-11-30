// Admin-curated service template. With a `trade` it also appears as a chip
// under "Popular in <trade>" on the artisan's "Add a service" sheet.
export class BaseService {
  constructor(
    public readonly id: string,
    public readonly title: string,
    public readonly description: string,
    public readonly bio: string,
    public readonly createdBy: string, // e.g., adminId
    public readonly isActive: boolean = true,
    public readonly trade?: string, // e.g. "PHONES & LAPTOPS"
    public readonly sortOrder: number = 100, // admin's ordering (lower first)
  ) {}
}
