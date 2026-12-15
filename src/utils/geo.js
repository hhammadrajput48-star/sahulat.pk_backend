export const toPoint = ({ longitude, latitude }) => ({
  type: 'Point',
  coordinates: [longitude, latitude],
});
