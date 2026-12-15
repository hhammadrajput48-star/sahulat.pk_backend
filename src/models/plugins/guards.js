const WRITE_QUERIES = [
  'updateOne',
  'updateMany',
  'findOneAndUpdate',
  'findOneAndReplace',
  'replaceOne',
  'deleteOne',
  'deleteMany',
  'findOneAndDelete',
];

// Append-only records (ledger, payment events, audit log): they can be inserted, never changed or removed.
// Corrections are made by inserting a new reversal record. Note: this guards Mongoose usage; raw driver
// calls (Model.collection.*) bypass it, so the DB user's privileges must also be limited in production.
export function immutableRecords(schema) {
  const fail = () => {
    const err = new Error(
      'Immutable records cannot be modified or deleted; insert a reversal instead',
    );
    err.name = 'ImmutableRecordError';
    throw err;
  };
  schema.pre('save', function () {
    if (!this.isNew) fail();
  });
  schema.pre(WRITE_QUERIES, { document: false, query: true }, fail);
  schema.pre('deleteOne', { document: true, query: false }, fail);
}

// Business records are never hard-deleted: use status changes / anonymization. A retention job may delete
// explicitly with Model.deleteMany(filter).setOptions({ allowHardDelete: true }).
export function preventHardDelete(schema) {
  const fail = () => {
    const err = new Error('Hard deletion is not allowed for this record; use soft delete instead');
    err.name = 'HardDeleteBlockedError';
    throw err;
  };
  schema.pre(
    ['deleteOne', 'deleteMany', 'findOneAndDelete'],
    { document: false, query: true },
    function () {
      if (!this.getOptions().allowHardDelete) fail();
    },
  );
  schema.pre('deleteOne', { document: true, query: false }, fail);
}
