import pool from '../config/db.js';

// Dashboard stats endpoint
// - Tanpa ?month=  -> mode TAHUNAN (dipakai dashboard utama)
// - Dengan ?month= -> mode BULANAN (dipakai halaman "Lihat Detail" Produk Terlaris)
export const getDashboardStats = async (req, res) => {
    try {
        const year = parseInt(req.query.year) || new Date().getFullYear();
        const month = req.query.month ? parseInt(req.query.month) : null;

        // 1. Get total products count
        const [productCount] = await pool.query('SELECT COUNT(*) as total FROM products');

        // 2. Get total orders count
        const [orderCount] = await pool.query('SELECT COUNT(*) as total FROM orders');

        // 3. Get total users count
        const [userCount] = await pool.query('SELECT COUNT(*) as total FROM users');

        let revenueData, revenueTrend, topProducts;

        if (month) {
            // ===================== MODE BULANAN =====================
            // (untuk halaman "Lihat Detail" Produk Terlaris)

            [revenueData] = await pool.query(`
                SELECT COALESCE(SUM(total_amount),0) AS total
                FROM orders
                WHERE payment_status='paid'
                AND MONTH(created_at)=?
                AND YEAR(created_at)=?
            `, [month, year]);

            const [dailyRevenue] = await pool.query(`
                SELECT
                    DAY(created_at) AS day,
                    SUM(total_amount) AS revenue
                FROM orders
                WHERE payment_status='paid'
                AND MONTH(created_at)=?
                AND YEAR(created_at)=?
                GROUP BY DAY(created_at)
                ORDER BY DAY(created_at)
            `, [month, year]);

            const totalDays = new Date(year, month, 0).getDate();
            revenueTrend = [];
            for (let day = 1; day <= totalDays; day++) {
                const data = dailyRevenue.find(item => item.day === day);
                revenueTrend.push({ day, revenue: data ? Number(data.revenue) : 0 });
            }

            [topProducts] = await pool.query(`
                SELECT
                    p.id,
                    p.name,
                    SUM(oi.quantity) AS totalSold,
                    SUM(oi.subtotal) AS totalRevenue
                FROM order_items oi
                JOIN products p ON oi.product_id = p.id
                JOIN orders o ON oi.order_id = o.id
                WHERE o.payment_status='paid'
                AND MONTH(o.created_at)=?
                AND YEAR(o.created_at)=?
                GROUP BY p.id, p.name
                ORDER BY totalSold DESC
                LIMIT 5
            `, [month, year]);

        } else {
            // ===================== MODE TAHUNAN =====================
            // (untuk dashboard utama)

            [revenueData] = await pool.query(`
                SELECT COALESCE(SUM(total_amount),0) AS total
                FROM orders
                WHERE payment_status='paid'
                AND YEAR(created_at)=?
            `, [year]);

            const [monthlyRevenue] = await pool.query(`
                SELECT
                    MONTH(created_at) AS month,
                    SUM(total_amount) AS revenue
                FROM orders
                WHERE payment_status='paid'
                AND YEAR(created_at)=?
                GROUP BY MONTH(created_at)
                ORDER BY MONTH(created_at)
            `, [year]);

            revenueTrend = [];
            for (let m = 1; m <= 12; m++) {
                const data = monthlyRevenue.find(item => item.month === m);
                revenueTrend.push({ month: m, revenue: data ? Number(data.revenue) : 0 });
            }

            [topProducts] = await pool.query(`
                SELECT
                    p.id,
                    p.name,
                    SUM(oi.quantity) AS totalSold,
                    SUM(oi.subtotal) AS totalRevenue
                FROM order_items oi
                JOIN products p ON oi.product_id = p.id
                JOIN orders o ON oi.order_id = o.id
                WHERE o.payment_status='paid'
                AND YEAR(o.created_at)=?
                GROUP BY p.id, p.name
                ORDER BY totalSold DESC
                LIMIT 5
            `, [year]);
        }

        // =============================
        // BEST SELLER
        // =============================
        const bestSeller = topProducts.length
            ? topProducts[0]
            : { name: "-", totalSold: 0, totalRevenue: 0 };

        // =============================
        // TOTAL PRODUK TERJUAL
        // =============================
        const totalSoldProducts = topProducts.reduce(
            (sum, item) => sum + Number(item.totalSold),
            0
        );

        // 6. Get latest 5 orders with details
        const [latestOrders] = await pool.query(`
            SELECT
                o.id,
                o.order_code,
                o.total_amount,
                o.payment_status,
                o.payment_method,
                o.created_at,
                u.name as user_name,
                u.email as user_email
            FROM orders o
            LEFT JOIN users u ON o.user_id = u.id
            ORDER BY o.created_at DESC
            LIMIT 5
        `);

        res.status(200).json({
            success: true,
            data: {
                cards: {
                    totalProducts: productCount[0].total,
                    totalOrders: orderCount[0].total,
                    totalRevenue: parseFloat(revenueData[0].total),
                    totalUsers: userCount[0].total
                },
                revenueTrend: revenueTrend,
                bestSeller: {
                    name: bestSeller.name,
                    totalSold: Number(bestSeller.totalSold),
                    totalRevenue: Number(bestSeller.totalRevenue)
                },
                salesSummary: {
                    totalSold: totalSoldProducts
                },
                topProducts: topProducts.map(item => ({
                    id: item.id,
                    name: item.name,
                    totalSold: Number(item.totalSold),
                    totalRevenue: Number(item.totalRevenue)
                })),
                latestOrders: latestOrders.map(order => ({
                    id: order.id,
                    orderCode: order.order_code,
                    totalAmount: parseFloat(order.total_amount),
                    paymentStatus: order.payment_status,
                    paymentMethod: order.payment_method,
                    createdAt: order.created_at,
                    userName: order.user_name,
                    userEmail: order.user_email
                }))
            }
        });

    } catch (error) {
        console.error('Error getting dashboard stats:', error);
        res.status(500).json({
            success: false,
            message: 'Terjadi kesalahan pada server'
        });
    }
};