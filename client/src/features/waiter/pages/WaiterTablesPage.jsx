import { useMemo, useState } from 'react';
import { Link, useOutletContext } from 'react-router-dom';
import UpiChecksPanel from '../../../components/staff/UpiChecksPanel.jsx';
import { AnimatePresence, motion } from 'framer-motion';
import { useAuth } from '../../../context/AuthContext';
import WaiterHeader from '../components/WaiterHeader';
import AssistanceAlertCard from '../components/AssistanceAlertCard';
import TableDetailsPopup from '../components/TableDetailsPopup';
import TableStatusCard from '../components/TableStatusCard';

export default function WaiterTablesPage() {
  const { user } = useAuth();
  const [showAllTables, setShowAllTables] = useState(false);
  const [openTableId, setOpenTableId] = useState(null);

  const {
    tables,
    assistanceRequests,
    readyOrders,
    stats,
    isLoading,
    isRefreshing,
    connectionState,
    acknowledgingRequestId,
    refreshWorkspace,
    acknowledgeAssistance,
    resolveAssistance,
    clearingTableId,
    clearTable,
    soundEnabled,
    toggleSound,
    realtimeTick,
  } = useOutletContext();

  const visibleTables = useMemo(() => {
    if (showAllTables) return tables;
    const occupiedFirst = [
      ...tables.filter((t) => t.status === 'Occupied'),
      ...tables.filter((t) => t.status !== 'Occupied'),
    ];
    return occupiedFirst.slice(0, 6);
  }, [showAllTables, tables]);

  // Read from the list, so the popup follows live updates
  const openTable = tables.find((t) => t.id === openTableId);
  const currentUserId = user?.id || user?._id;

  const firstName = (user?.name || 'Floor Team').split(' ')[0];
  const floorLabel = user?.shiftDetails?.floor || 'Main floor';
  const shiftStatus = user?.status || 'On shift';

  return (
    <>
      <WaiterHeader
        title="Your floor, in flow."
        subtitle={`Hi ${firstName} · ${floorLabel} · ${shiftStatus}`}
        connectionState={connectionState}
        isRefreshing={isRefreshing}
        onRefresh={refreshWorkspace}
        soundEnabled={soundEnabled}
        onToggleSound={toggleSound}
      />

      <main className="flex-1 px-6 py-5 flex flex-col items-start gap-4">
        <UpiChecksPanel area="waiter" refreshKey={realtimeTick} />
        <Link
          to="/waiter/ready"
          className="w-full bg-secondary rounded-lg px-4 py-3.5 flex items-center justify-between gap-4 font-sans font-semibold text-[14px] leading-[20px] text-text hover:bg-secondary/80 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        >
          <span>
            {stats.totalTables ?? tables.length} tables · {stats.occupiedTables ?? 0} occupied
          </span>
          <span className="text-primary">
            {stats.readyOrdersCount ?? readyOrders.length} ready
          </span>
        </Link>

        {assistanceRequests.length > 0 ? (
          <div className="w-full flex flex-col gap-3">
            {assistanceRequests.map((reqItem) => (
              <AssistanceAlertCard
                key={reqItem.id}
                request={reqItem}
                isAcknowledging={acknowledgingRequestId === reqItem.id}
                onAcknowledge={acknowledgeAssistance}
                onResolve={resolveAssistance}
              />
            ))}
          </div>
        ) : (
          !isLoading && (
            <div className="w-full rounded-lg bg-surface px-4 py-3 font-sans text-[12px] leading-[18px] text-muted">
              No active waiter assistance requests.
            </div>
          )
        )}

        {isLoading ? (
          <div className="w-full flex flex-col gap-2.5">
            {[1, 2, 3, 4].map((n) => (
              <div key={n} className="h-[68px] rounded-lg bg-surface/70 animate-pulse" />
            ))}
          </div>
        ) : tables.length === 0 ? (
          <div className="w-full bg-surface rounded-lg p-5 font-sans text-[13px] text-muted">
            No tables found for this cafe.
          </div>
        ) : (
          <section
            aria-label="Floor tables"
            className="w-full flex flex-col gap-2.5"
          >
            {visibleTables.map((table, index) => (
              <TableStatusCard
                key={table.id}
                table={table}
                index={index}
                currentUserId={currentUserId}
                onOpen={() => setOpenTableId(table.id)}
              />
            ))}
          </section>
        )}

        {tables.length > 6 && (
          <motion.button
            type="button"
            onClick={() => setShowAllTables((prev) => !prev)}
            whileHover={{ scale: 1.02 }}
            whileTap={{ scale: 0.97 }}
            transition={{ duration: 0.14 }}
            className="bg-surface text-text rounded-md px-5 py-3 font-sans font-semibold text-[14px] leading-[20px] focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            {showAllTables ? 'Show fewer tables' : `View all ${tables.length} tables`}
          </motion.button>
        )}
      </main>

      <AnimatePresence>
        {openTable && (
          <TableDetailsPopup
            key={openTable.id}
            table={openTable}
            currentUserId={currentUserId}
            isClearing={clearingTableId === openTable.id}
            onClear={clearTable}
            onChanged={() => refreshWorkspace?.({ silent: true })}
            onClose={() => setOpenTableId(null)}
          />
        )}
      </AnimatePresence>
    </>
  );
}
