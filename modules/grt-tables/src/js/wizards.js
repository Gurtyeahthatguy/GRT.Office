/** File › Wizards › Table: Base's sample tables, a few fields each, to start a table from. */

import { newColumn } from './schema.js';

// Name, then each field as name:type, the first one the key.
const SAMPLES = {
  Business: {
    Customers: 'CustomerID:INTEGER Company:TEXT ContactName:TEXT Address:TEXT City:TEXT PostalCode:TEXT Country:TEXT Phone:TEXT Email:TEXT Notes:TEXT',
    Employees: 'EmployeeID:INTEGER FirstName:TEXT LastName:TEXT Title:TEXT Department:TEXT HireDate:DATE Phone:TEXT Email:TEXT Salary:REAL',
    Orders: 'OrderID:INTEGER CustomerID:INTEGER EmployeeID:INTEGER OrderDate:DATE ShipDate:DATE ShipAddress:TEXT Total:REAL Paid:BOOLEAN',
    Products: 'ProductID:INTEGER Name:TEXT Description:TEXT Category:TEXT UnitPrice:REAL UnitsInStock:INTEGER Discontinued:BOOLEAN',
    Suppliers: 'SupplierID:INTEGER Company:TEXT ContactName:TEXT Address:TEXT City:TEXT Country:TEXT Phone:TEXT',
    Projects: 'ProjectID:INTEGER Name:TEXT Description:TEXT StartDate:DATE EndDate:DATE Budget:REAL Done:BOOLEAN',
  },
  Personal: {
    Addresses: 'AddressID:INTEGER FirstName:TEXT LastName:TEXT Street:TEXT City:TEXT PostalCode:TEXT Country:TEXT Phone:TEXT Email:TEXT Birthday:DATE',
    Books: 'BookID:INTEGER Title:TEXT Author:TEXT Publisher:TEXT Year:INTEGER ISBN:TEXT Read:BOOLEAN Notes:TEXT',
    Recipes: 'RecipeID:INTEGER Name:TEXT Category:TEXT Ingredients:TEXT Instructions:TEXT Servings:INTEGER PreparationTime:INTEGER',
    Music: 'RecordingID:INTEGER Title:TEXT Artist:TEXT Year:INTEGER Genre:TEXT Format:TEXT Rating:INTEGER',
    Household: 'ItemID:INTEGER Item:TEXT Room:TEXT Purchased:DATE Price:REAL Warranty:DATE Notes:TEXT',
    Plants: 'PlantID:INTEGER Name:TEXT LatinName:TEXT Planted:DATE Watering:TEXT Sun:TEXT Notes:TEXT',
  },
};

/** The sample tables by category, each with its fields. */
export function sampleTables() {
  return Object.entries(SAMPLES).map(([category, tables]) => ({
    category,
    tables: Object.entries(tables).map(([name, spec]) => ({ name, fields: spec.split(' ').map((f) => { const [field, type] = f.split(':'); return { name: field, type }; }) })),
  }));
}

/** A table for the designer, from a sample and the fields chosen of it; the key is always kept. */
export function sampleDesign(sample, chosen, name = sample.name) {
  const [key, ...rest] = sample.fields;
  return {
    name,
    columns: [
      { ...newColumn(key.name), type: 'INTEGER', primaryKey: true, notNull: true },
      ...rest.filter((f) => chosen.includes(f.name)).map((f) => ({ ...newColumn(f.name), type: f.type })),
    ],
  };
}
