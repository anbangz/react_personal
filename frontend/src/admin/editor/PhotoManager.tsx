import * as React from "react";
import { Photo } from "../../blog/types";
import { AdminApiError, uploadPhoto } from "../../api/admin";
import { jpegFilename, resizeImage } from "../resizeImage";

export type PhotosUpdate = (photos: Photo[]) => Photo[];

export interface PhotoManagerProps {
  photos: Photo[];
  onChange: (update: PhotosUpdate) => void;
  onInsert: (photo: Photo) => void;
  onUploadingChange?: (uploading: boolean) => void;
  /** Upload errors go to the editor's single error region; null when an upload starts. */
  onError: (message: string | null) => void;
}

function move(photos: Photo[], from: number, to: number): Photo[] {
  if (to < 0 || to >= photos.length) return photos;
  const next = photos.slice();
  const [photo] = next.splice(from, 1);
  next.splice(to, 0, photo);
  return next;
}

export const PhotoManager: React.FunctionComponent<PhotoManagerProps> = ({
  photos,
  onChange,
  onInsert,
  onUploadingChange,
  onError,
}) => {
  const [progress, setProgress] = React.useState<{ done: number; total: number } | null>(null);
  const inputId = React.useId();
  const insertHintId = React.useId();

  const handleFiles = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const files = Array.from(input.files ?? []);
    // Clear now so choosing the same file again still fires a change.
    input.value = "";
    if (files.length === 0) return;

    onError(null);
    onUploadingChange?.(true);
    const failures: string[] = [];
    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      setProgress({ done: i, total: files.length });
      try {
        const blob = await resizeImage(file);
        const src = await uploadPhoto(blob, jpegFilename(file.name));
        onChange((current) => [...current, { src, caption: "", order: current.length }]);
      } catch (err) {
        // A 401 has already sent the admin back to sign-in; stop uploading.
        if (err instanceof AdminApiError && err.status === 401) break;
        failures.push(`Couldn't upload ${file.name}: ${(err as Error).message}`);
      }
    }
    setProgress(null);
    onUploadingChange?.(false);
    if (failures.length > 0) {
      onError(failures.join(" "));
    }
  };

  const setCaption = (index: number, caption: string) => {
    onChange((current) =>
      current.map((photo, i) => (i === index ? { ...photo, caption } : photo))
    );
  };

  return (
    <fieldset className="admin-editor__photos">
      <legend className="admin-editor__label">Photos</legend>

      {photos.length > 0 && (
        <ol className="admin-editor__photo-list" aria-label="Photos">
          {photos.map((photo, index) => {
            const n = index + 1;
            return (
              <li key={`${photo.src}-${index}`} className="admin-editor__photo">
                <img
                  className="admin-editor__photo-thumb"
                  src={photo.src}
                  alt={photo.caption || `Photo ${n}`}
                />
                <div className="admin-editor__photo-body">
                  <input
                    className="admin-editor__input"
                    type="text"
                    value={photo.caption ?? ""}
                    placeholder="Caption"
                    aria-label={`Caption for photo ${n}`}
                    onChange={(e) => setCaption(index, e.target.value)}
                  />
                  <div className="admin-editor__photo-actions">
                    <button
                      type="button"
                      className="button is-small"
                      aria-label={`Move photo ${n} up`}
                      disabled={index === 0}
                      onClick={() => onChange((current) => move(current, index, index - 1))}
                    >
                      Up
                    </button>
                    <button
                      type="button"
                      className="button is-small"
                      aria-label={`Move photo ${n} down`}
                      disabled={index === photos.length - 1}
                      onClick={() => onChange((current) => move(current, index, index + 1))}
                    >
                      Down
                    </button>
                    <button
                      type="button"
                      className="button is-small"
                      aria-label={`Insert photo ${n} into content`}
                      aria-describedby={insertHintId}
                      onClick={() => onInsert(photo)}
                    >
                      Insert
                    </button>
                    <button
                      type="button"
                      className="button is-small"
                      aria-label={`Remove photo ${n}`}
                      onClick={() =>
                        onChange((current) => current.filter((_, i) => i !== index))
                      }
                    >
                      Remove
                    </button>
                  </div>
                </div>
              </li>
            );
          })}
        </ol>
      )}
      {photos.length > 0 && (
        <p id={insertHintId} className="admin-editor__hint">
          Gallery photos already appear at the top of the post. Insert only to also show a
          photo inside the text.
        </p>
      )}

      <input
        id={inputId}
        className="admin-editor__file-input"
        type="file"
        accept="image/*"
        multiple
        disabled={progress !== null}
        onChange={handleFiles}
      />
      <label htmlFor={inputId} className="button admin-editor__add-photos">
        Add photos
      </label>
      <p className="admin-editor__hint">
        Photos are resized to at most 2048px and saved as JPEG. Save the post to keep them.
      </p>

      {progress && (
        <p className="admin-editor__muted" role="status">
          Uploading photo {progress.done + 1} of {progress.total}...
        </p>
      )}
    </fieldset>
  );
};
