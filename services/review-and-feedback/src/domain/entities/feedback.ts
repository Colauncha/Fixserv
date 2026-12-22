import { BadRequestError } from "@fixserv-colauncha/shared";

export class Feedback {
  private _comment: string;
  private _moderationNotes: string[] = [];
  private _attachments: string[] = [];

  // The comment is optional: a client may leave only a star rating.
  constructor(comment?: string | null) {
    if (comment !== undefined && comment !== null && typeof comment !== "string") {
      throw new BadRequestError("Feedback comment must be a string");
    }
    const clean = (comment ?? "").trim();
    if (clean.length > 500) {
      throw new BadRequestError("Feedback comment too long (max 500 characters)");
    }
    this._comment = clean;
  }

  addModerationNote(note: string) {
    this._moderationNotes.push(note);
  }

  addAttachment(url: string) {
    // Validate URL format
    this._attachments.push(url);
  }

  get comment() {
    return this._comment;
  }
  get attachments() {
    return [...this._attachments];
  }
  get moderationNotes() {
    return [...this._moderationNotes];
  }
}
