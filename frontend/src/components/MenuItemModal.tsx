import { UtensilsCrossed, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { MenuItem } from '../types/restaurant';
import { Button, Input } from './ui';

interface MenuItemModalProps {
  item: MenuItem | null; // null = create mode
  submitting: boolean;
  onClose: () => void;
  onSubmit: (values: {
    name: string;
    description: string | null;
    price: number;
    imageUrl: string | null;
    isAvailable: boolean;
  }) => Promise<void>;
}

export function MenuItemModal({
  item,
  submitting,
  onClose,
  onSubmit,
}: MenuItemModalProps) {
  const [name, setName] = useState(item?.name ?? '');
  const [description, setDescription] = useState(item?.description ?? '');
  const [price, setPrice] = useState(item ? String(item.price) : '');
  const [imageUrl, setImageUrl] = useState(item?.imageUrl ?? '');
  const [isAvailable, setIsAvailable] = useState(item?.isAvailable ?? true);
  const [previewFailed, setPreviewFailed] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    setPreviewFailed(false);
  }, [imageUrl]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const trimmedName = name.trim();
    if (!trimmedName) {
      setFormError('Dish name is required.');
      return;
    }

    const parsedPrice = Number(price);
    if (!Number.isFinite(parsedPrice) || parsedPrice <= 0 || parsedPrice > 100_000) {
      setFormError('Price must be a positive number up to ₹100,000.');
      return;
    }
    const decimals = price.trim().split('.')[1];
    if (decimals && decimals.length > 2) {
      setFormError('Price can have at most 2 decimal places.');
      return;
    }

    const trimmedImage = imageUrl.trim();
    if (
      trimmedImage &&
      !(
        trimmedImage.startsWith('/') ||
        trimmedImage.startsWith('https://') ||
        trimmedImage.startsWith('http://')
      )
    ) {
      setFormError('Image URL must start with https://, http://, or /');
      return;
    }

    await onSubmit({
      name: trimmedName,
      description: description.trim() ? description.trim() : null,
      price: parsedPrice,
      imageUrl: trimmedImage ? trimmedImage : null,
      isAvailable,
    });
  };

  const trimmedPreview = imageUrl.trim();

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="menu-item-modal-title"
    >
      <div className="fixed inset-0 bg-ink-primary/40 backdrop-blur-[2px]" onClick={onClose} />

      <div className="animate-page-in relative z-10 w-full max-w-lg rounded-card border border-warm-border bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-warm-border px-6 py-4">
          <h2 id="menu-item-modal-title" className="text-lg font-extrabold text-ink-primary">
            {item ? 'Edit dish' : 'Add new dish'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-warm-border text-ink-secondary hover:text-ink-primary"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4 p-6">
          {formError && (
            <p className="rounded-control border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-semibold text-rose-700">
              {formError}
            </p>
          )}

          <Input
            label="Dish name"
            name="dishName"
            required
            maxLength={120}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Hyderabadi Chicken Dum Biryani"
          />

          <div>
            <label
              htmlFor="dish-description"
              className="mb-1.5 block text-sm font-semibold text-ink-primary"
            >
              Description (optional)
            </label>
            <textarea
              id="dish-description"
              rows={2}
              maxLength={500}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Short appetizing description..."
              className="w-full rounded-control border border-warm-border bg-white px-3.5 py-2.5 text-sm text-ink-primary placeholder:text-ink-muted outline-none transition focus:border-brand-orange focus:ring-4 focus:ring-brand-orange/15"
            />
          </div>

          <Input
            label="Price (INR)"
            name="dishPrice"
            type="number"
            step="0.01"
            min="0.01"
            max="100000"
            required
            value={price}
            onChange={(e) => setPrice(e.target.value)}
            placeholder="249.00"
          />

          <div className="space-y-2">
            <Input
              label="Image URL (optional)"
              name="dishImageUrl"
              value={imageUrl}
              onChange={(e) => setImageUrl(e.target.value)}
              placeholder="/images/biryani-cover.jpg or https://..."
            />
            {trimmedPreview && (
              <div className="flex items-center gap-3 rounded-control border border-warm-border bg-warm-canvas p-2.5">
                {previewFailed ? (
                  <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-xl bg-brand-orange-soft text-brand-orange">
                    <UtensilsCrossed className="h-5 w-5" />
                  </div>
                ) : (
                  <img
                    src={trimmedPreview}
                    alt="Dish preview"
                    onError={() => setPreviewFailed(true)}
                    className="h-16 w-16 shrink-0 rounded-xl object-cover ring-1 ring-warm-border"
                  />
                )}
                <p className="text-xs text-ink-secondary">
                  {previewFailed
                    ? 'Could not load image preview from that URL.'
                    : 'Live image preview'}
                </p>
              </div>
            )}
          </div>

          <label className="flex cursor-pointer items-center gap-2.5 text-sm font-semibold text-ink-primary">
            <input
              type="checkbox"
              checked={isAvailable}
              onChange={(e) => setIsAvailable(e.target.checked)}
              className="h-4 w-4 rounded border-warm-border accent-brand-orange"
            />
            <span>Available to customers immediately</span>
          </label>

          <div className="flex flex-col-reverse gap-2.5 pt-2 sm:flex-row sm:justify-end">
            <Button type="button" variant="outline" size="sm" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" size="sm" loading={submitting}>
              {item ? 'Save changes' : 'Create dish'}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}
