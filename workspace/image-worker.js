self.onmessage = async ({ data: { id, value } }) => {
  let image;
  try {
    image = await createImageBitmap(value, { imageOrientation: 'from-image' });
    const scale = Math.min(1, 2000 / Math.max(image.width, image.height));
    const width = Math.max(1, Math.floor(image.width * scale));
    const height = Math.max(1, Math.floor(image.height * scale));
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext('2d', { willReadFrequently: true });
    context.fillStyle = '#fff';
    context.fillRect(0, 0, width, height);
    context.drawImage(image, 0, 0, width, height);
    const rgba = context.getImageData(0, 0, width, height).data;
    const pixels = new Uint8Array(width * height * 3);
    for (let i = 0, j = 0; i < rgba.length; i += 4, j += 3) {
      pixels[j] = rgba[i];
      pixels[j + 1] = rgba[i + 1];
      pixels[j + 2] = rgba[i + 2];
    }
    self.postMessage({ id, result: { pixels, width, height } }, [pixels.buffer]);
  } catch (error) {
    self.postMessage({ id, error: error.message });
  } finally {
    image?.close();
  }
};
