import { z } from "zod";

export const BusinessQuestionEnum = z.enum([
  "monthly_revenue",
  "top_products",
  "best_customers",
  "revenue_by_category",
  "average_order_value",
  "order_count_by_status",
  "recent_orders",
  "customer_city_breakdown",
  "products_never_ordered",
  "repeat_customers",
]);

export type BusinessQuestion = z.infer<typeof BusinessQuestionEnum>;

export type QueryRunner = (
  sql: string,
  params: unknown[],
) => Promise<Array<Record<string, unknown>>>;

export const SCHEMA_SUMMARY = {
  normalForm: "3NF (with deliberate historical unit_price_cents copy on order_items)",
  tables: [
    {
      name: "customers",
      primaryKey: ["org_id", "customer_id"],
      columns: ["org_id", "customer_id", "name", "email", "city", "created_at"],
      foreignKeys: [],
    },
    {
      name: "categories",
      primaryKey: ["org_id", "category_id"],
      columns: ["org_id", "category_id", "name"],
      foreignKeys: [],
    },
    {
      name: "products",
      primaryKey: ["org_id", "product_id"],
      columns: ["org_id", "product_id", "category_id", "sku", "name", "catalog_price_cents"],
      foreignKeys: ["(org_id, category_id) -> categories(org_id, category_id)"],
    },
    {
      name: "orders",
      primaryKey: ["org_id", "order_id"],
      columns: ["org_id", "order_id", "customer_id", "order_date", "status", "created_at"],
      foreignKeys: ["(org_id, customer_id) -> customers(org_id, customer_id)"],
    },
    {
      name: "order_items",
      primaryKey: ["org_id", "order_id", "line_number"],
      columns: ["org_id", "order_id", "line_number", "product_id", "quantity", "unit_price_cents"],
      foreignKeys: [
        "(org_id, order_id) -> orders(org_id, order_id)",
        "(org_id, product_id) -> products(org_id, product_id)",
      ],
    },
  ],
};

/**
 * Fixed, parameterized SQL queries — never accepts SQL from the model.
 * Every query scopes strictly by $1 = caller's verified org_id.
 */
export const QUESTION_QUERIES: Record<
  BusinessQuestion,
  { description: string; sql: string }
> = {
  monthly_revenue: {
    description: "Total completed revenue grouped by month.",
    sql: `SELECT TO_CHAR(o.order_date, 'YYYY-MM') AS month,
                 SUM(oi.quantity * oi.unit_price_cents) AS revenue_cents
          FROM orders o
          JOIN order_items oi ON oi.org_id = o.org_id AND oi.order_id = o.order_id
          WHERE o.org_id = $1 AND o.status = 'completed'
          GROUP BY 1
          ORDER BY 1 DESC`,
  },
  top_products: {
    description: "Top-selling products by revenue and units sold.",
    sql: `SELECT p.sku, p.name,
                 SUM(oi.quantity) AS units_sold,
                 SUM(oi.quantity * oi.unit_price_cents) AS revenue_cents
          FROM order_items oi
          JOIN products p ON p.org_id = oi.org_id AND p.product_id = oi.product_id
          WHERE oi.org_id = $1
          GROUP BY p.sku, p.name
          ORDER BY revenue_cents DESC
          LIMIT 10`,
  },
  best_customers: {
    description: "Customers ranked by total spend.",
    sql: `SELECT c.customer_id, c.name, c.city,
                 COUNT(DISTINCT o.order_id) AS order_count,
                 SUM(oi.quantity * oi.unit_price_cents) AS total_spend_cents
          FROM customers c
          JOIN orders o ON o.org_id = c.org_id AND o.customer_id = c.customer_id
          JOIN order_items oi ON oi.org_id = o.org_id AND oi.order_id = o.order_id
          WHERE c.org_id = $1
          GROUP BY c.customer_id, c.name, c.city
          ORDER BY total_spend_cents DESC
          LIMIT 10`,
  },
  revenue_by_category: {
    description: "Sales revenue broken down by product category.",
    sql: `SELECT cat.name AS category,
                 SUM(oi.quantity * oi.unit_price_cents) AS revenue_cents
          FROM order_items oi
          JOIN products p ON p.org_id = oi.org_id AND p.product_id = oi.product_id
          JOIN categories cat ON cat.org_id = p.org_id AND cat.category_id = p.category_id
          WHERE oi.org_id = $1
          GROUP BY cat.name
          ORDER BY revenue_cents DESC`,
  },
  average_order_value: {
    description: "Average order value across all orders.",
    sql: `SELECT ROUND(AVG(order_total))::INTEGER AS avg_order_cents
          FROM (
            SELECT o.order_id, SUM(oi.quantity * oi.unit_price_cents) AS order_total
            FROM orders o
            JOIN order_items oi ON oi.org_id = o.org_id AND oi.order_id = o.order_id
            WHERE o.org_id = $1
            GROUP BY o.order_id
          ) totals`,
  },
  order_count_by_status: {
    description: "Count of orders grouped by status.",
    sql: `SELECT status, COUNT(*)::INTEGER AS order_count
          FROM orders
          WHERE org_id = $1
          GROUP BY status
          ORDER BY order_count DESC`,
  },
  recent_orders: {
    description: "Most recent 10 orders with customer name and total.",
    sql: `SELECT o.order_id, o.order_date, o.status, c.name AS customer_name,
                 SUM(oi.quantity * oi.unit_price_cents) AS total_cents
          FROM orders o
          JOIN customers c ON c.org_id = o.org_id AND c.customer_id = o.customer_id
          JOIN order_items oi ON oi.org_id = o.org_id AND oi.order_id = o.order_id
          WHERE o.org_id = $1
          GROUP BY o.order_id, o.order_date, o.status, c.name
          ORDER BY o.order_date DESC
          LIMIT 10`,
  },
  customer_city_breakdown: {
    description: "Customer count and revenue by city.",
    sql: `SELECT c.city,
                 COUNT(DISTINCT c.customer_id)::INTEGER AS customers,
                 COALESCE(SUM(oi.quantity * oi.unit_price_cents), 0)::INTEGER AS revenue_cents
          FROM customers c
          LEFT JOIN orders o ON o.org_id = c.org_id AND o.customer_id = c.customer_id
          LEFT JOIN order_items oi ON oi.org_id = o.org_id AND oi.order_id = o.order_id
          WHERE c.org_id = $1
          GROUP BY c.city
          ORDER BY revenue_cents DESC`,
  },
  products_never_ordered: {
    description: "Catalog products that have zero order lines.",
    sql: `SELECT p.sku, p.name, p.catalog_price_cents
          FROM products p
          LEFT JOIN order_items oi ON oi.org_id = p.org_id AND oi.product_id = p.product_id
          WHERE p.org_id = $1 AND oi.order_id IS NULL
          ORDER BY p.name ASC`,
  },
  repeat_customers: {
    description: "Customers with 2 or more orders.",
    sql: `SELECT c.customer_id, c.name, COUNT(o.order_id)::INTEGER AS order_count
          FROM customers c
          JOIN orders o ON o.org_id = c.org_id AND o.customer_id = c.customer_id
          WHERE c.org_id = $1
          GROUP BY c.customer_id, c.name
          HAVING COUNT(o.order_id) >= 2
          ORDER BY order_count DESC`,
  },
};

export const FLAT_COMPARISON_SQL: Record<"customer_city_breakdown" | "top_products", string> = {
  customer_city_breakdown: `SELECT customer_city AS city, COUNT(DISTINCT customer_name)::INTEGER AS customers, SUM(line_total_cents)::INTEGER AS revenue_cents FROM staging.flat_sales WHERE org_id = $1 GROUP BY customer_city ORDER BY revenue_cents DESC`,
  top_products: `SELECT products_and_qty AS product_cell, SUM(line_total_cents)::INTEGER AS revenue_cents FROM staging.flat_sales WHERE org_id = $1 GROUP BY products_and_qty ORDER BY revenue_cents DESC`,
};
