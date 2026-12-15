-- Synthetic revenue fixture from xdanny/multiturn-sql-finetuning (MIT).

CREATE TABLE customers (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    country_code TEXT NOT NULL
);

CREATE TABLE orders (
    id INTEGER PRIMARY KEY,
    customer_id INTEGER NOT NULL,
    amount REAL NOT NULL,
    order_date TEXT NOT NULL,
    FOREIGN KEY(customer_id) REFERENCES customers(id)
);

CREATE TABLE campaigns (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL
);

CREATE TABLE order_promotions (
    order_id INTEGER NOT NULL,
    campaign_id INTEGER NOT NULL,
    source_event TEXT NOT NULL,
    FOREIGN KEY(order_id) REFERENCES orders(id),
    FOREIGN KEY(campaign_id) REFERENCES campaigns(id)
);

INSERT INTO customers (id, name, country_code) VALUES
    (1, 'Alice', 'FR'),
    (2, 'Bruno', 'FR'),
    (3, 'Cara', 'US');

INSERT INTO orders (id, customer_id, amount, order_date) VALUES
    (1, 1, 100.0, '2026-01-01'),
    (2, 2, 25.0, '2026-01-02'),
    (3, 3, 200.0, '2026-01-03');

INSERT INTO campaigns (id, name) VALUES
    (1, 'Winter retention'),
    (2, 'VIP expansion');

INSERT INTO order_promotions (order_id, campaign_id, source_event) VALUES
    (1, 1, 'email'),
    (1, 1, 'coupon'),
    (2, 1, 'email'),
    (3, 2, 'email');
