'use strict';

/** Every permission the system knows about, grouped for the role editor. */
const PERMISSIONS = {
  view_materials: { group: 'Materials', label: 'View materials, rolls and dashboard' },
  manage_rolls: { group: 'Materials', label: 'Add and edit active rolls' },
  delete_rolls: { group: 'Materials', label: 'Delete active rolls' },
  manage_stock: { group: 'Materials', label: 'Add and edit stock materials' },
  delete_stock: { group: 'Materials', label: 'Delete stock materials' },
  scan_update: { group: 'Shop floor', label: 'Update stock and roll length by scanning QR codes (PIN)' },
  export_csv: { group: 'Shop floor', label: 'Export shelf stickers and roll tags (CSV)' },
  view_activity: { group: 'Reports', label: 'View activity log and usage history' },
  manage_units: { group: 'Settings', label: 'Create and edit measurement units' },
  manage_users: { group: 'Administration', label: 'Manage user accounts and PINs' },
  manage_roles: { group: 'Administration', label: 'Manage roles and permissions' },
  manage_settings: { group: 'Administration', label: 'Change system settings' },
};

const DEFAULT_ROLES = [
  {
    name: 'Administrator',
    description: 'Full access to everything, including users, roles and system settings.',
    system: true,
    permissions: '*',
  },
  {
    name: 'Production Manager',
    description: 'Manages materials, rolls, reordering and reports.',
    permissions: [
      'view_materials', 'manage_rolls', 'delete_rolls', 'manage_stock', 'delete_stock',
      'scan_update', 'export_csv', 'view_activity', 'manage_units',
    ],
  },
  {
    name: 'Sales',
    description: 'Checks material availability and stock levels.',
    permissions: ['view_materials', 'export_csv', 'view_activity', 'manage_units'],
  },
  {
    name: 'Wideformat Operator',
    description: 'Prints jobs, scans shelf stickers and roll tags to update stock.',
    permissions: ['view_materials', 'manage_rolls', 'manage_stock', 'scan_update', 'export_csv', 'manage_units'],
  },
];

module.exports = { PERMISSIONS, DEFAULT_ROLES };
