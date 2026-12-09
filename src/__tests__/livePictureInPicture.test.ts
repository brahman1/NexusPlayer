import { livePictureInPicture } from '../services/livePictureInPicture';

it('shrinks the picture on screen, and nothing once it is gone', async () => {
  const start = jest.fn();
  const unregister = livePictureInPicture.register(start);
  await expect(livePictureInPicture.start()).resolves.toBe(true);
  expect(start).toHaveBeenCalledTimes(1);
  unregister();
  await expect(livePictureInPicture.start()).resolves.toBe(false);
});

it('says so when the device refuses', async () => {
  const unregister = livePictureInPicture.register(() => Promise.reject(new Error('unsupported')));
  await expect(livePictureInPicture.start()).resolves.toBe(false);
  unregister();
});
